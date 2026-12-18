#!/usr/bin/env python3
"""
Portfolio Tracker Backend
- Static file server (local dev only)
- GET  /proxy?url=...         → CORS proxy for Yahoo Finance chart
- GET  /yfundamentals?symbol= → PE/FPE/PEG/EPS via yfinance
- POST /update-symbols        → 更新 GitHub repo 的 data/symbols.json
"""
import http.server
import urllib.request
import urllib.parse
import json
import os
import ssl
import threading

GITHUB_TOKEN = os.environ.get('GITHUB_TOKEN', '')
GITHUB_REPO  = 'forsmileangel/portfolio-tracker'
SYMBOLS_PATH = 'data/symbols.json'
CACHE_PATH   = 'data/cache.json'

PORT = int(os.environ.get('PORT', 3000))
DIR  = os.path.dirname(os.path.abspath(__file__))
MAX_UPSTREAM_BYTES = 2 * 1024 * 1024
YAHOO_PROXY_HOSTS = {
    'query1.finance.yahoo.com',
    'query2.finance.yahoo.com',
    'finance.yahoo.com',
}
SHEET_HOSTS = {'docs.google.com'}

# 所有對外 HTTPS 連線共用同一個 SSL context。
# 不共用時 Python 每次連線都重新載入整份 CA 憑證（實測每個請求約 34 ms CPU，共用後約 4 ms）。
# Render 免費方案只有 0.1 顆 CPU，等於每個請求要排 0.3 秒以上：同時十幾個請求就會超過前端的 5 秒逾時。
_SSL_CTX = ssl.create_default_context()
BUILD = 'shared-ssl-ctx'   # /health 會回報，用來確認 Render 已經部署到這一版


def _open_upstream(req, redirect_handler, timeout=15):
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=_SSL_CTX), redirect_handler)
    return opener.open(req, timeout=timeout)

_yf_cache = {}
_yf_lock  = threading.Lock()

def get_fundamentals(symbol):
    with _yf_lock:
        if symbol in _yf_cache:
            return _yf_cache[symbol]
    try:
        import yfinance as yf
        import pandas as pd
        t    = yf.Ticker(symbol)
        info = t.info

        # EPS 本季 / 下季預估
        eps_cur_q  = None
        eps_next_q = None
        try:
            ee = t.earnings_estimate
            if ee is not None:
                if '0q' in ee.index:
                    eps_cur_q  = float(ee.loc['0q',  'avg'])
                if '+1q' in ee.index:
                    eps_next_q = float(ee.loc['+1q', 'avg'])
        except Exception:
            pass

        # Revenue Growth FWD (next year)
        rev_fwd = None
        try:
            re = t.revenue_estimate
            if re is not None and '+1y' in re.index:
                rev_fwd = float(re.loc['+1y', 'growth'])
        except Exception:
            pass

        # 歷史平均 PE (近 5 年季頻)
        hist_avg_pe = None
        try:
            hist = t.history(period='5y', interval='3mo')['Close']
            hist.index = hist.index.tz_localize(None)
            fin = t.quarterly_financials
            for row in ['Diluted EPS', 'Basic EPS', 'EPS']:
                if row in fin.index:
                    eps_s = fin.loc[row].sort_index()
                    eps_s.index = pd.to_datetime(eps_s.index).tz_localize(None)
                    pe_list = []
                    for date, price in hist.items():
                        ttm = eps_s[eps_s.index <= date].head(4).sum()
                        if ttm > 0:
                            pe_list.append(price / ttm)
                    if pe_list:
                        hist_avg_pe = round(sum(pe_list) / len(pe_list), 2)
                    break
        except Exception:
            pass

        result = {
            'pe':           info.get('trailingPE'),
            'fpe':          info.get('forwardPE'),
            'peg':          info.get('trailingPegRatio'),
            'ps':           info.get('priceToSalesTrailing12Months'),
            'pb':           info.get('priceToBook'),
            'rev_yoy':      info.get('revenueGrowth'),
            'rev_fwd':      rev_fwd,
            'hist_avg_pe':  hist_avg_pe,
            'eps_ttm':      info.get('trailingEps'),
            'eps_cur_q':    eps_cur_q,
            'eps_next_q2':  eps_next_q,
            'eps_cur_y':    info.get('epsCurrentYear'),
            'eps_next_y':   info.get('epsForward'),
        }
    except Exception as e:
        result = {'error': str(e)}
    with _yf_lock:
        _yf_cache[symbol] = result
    return result


def _github_put(path, data, message):
    """通用 GitHub Contents API PUT（新增或更新檔案）"""
    import base64
    api_url = f'https://api.github.com/repos/{GITHUB_REPO}/contents/{path}'
    headers = {
        'Authorization': f'token {GITHUB_TOKEN}',
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'portfolio-tracker-backend',
    }
    # 取得現有 SHA（檔案不存在時略過）
    sha = None
    try:
        req = urllib.request.Request(api_url, headers=headers)
        with urllib.request.urlopen(req, timeout=15, context=_SSL_CTX) as r:
            sha = json.loads(r.read()).get('sha')
    except Exception:
        pass
    content = base64.b64encode(json.dumps(data, indent=2, ensure_ascii=False).encode()).decode()
    body_obj = {'message': message, 'content': content}
    if sha:
        body_obj['sha'] = sha
    req = urllib.request.Request(api_url, data=json.dumps(body_obj).encode(), headers=headers, method='PUT')
    with urllib.request.urlopen(req, timeout=15, context=_SSL_CTX) as r:
        r.read()

def github_update_symbols(symbols):
    _github_put(SYMBOLS_PATH, symbols, 'update symbols')

def github_update_cache(cache_data):
    _github_put(CACHE_PATH, cache_data, 'update cache')


def _validate_upstream_url(target, allowed_hosts, path_prefix=None):
    parsed = urllib.parse.urlparse(target)
    try:
        host = (parsed.hostname or '').lower().rstrip('.')
        port = parsed.port
    except ValueError as exc:
        raise ValueError('invalid target URL') from exc
    if parsed.scheme.lower() != 'https' or host not in allowed_hosts:
        raise ValueError('target host is not allowed')
    if port not in (None, 443) or parsed.username or parsed.password:
        raise ValueError('target URL is not allowed')
    if path_prefix and not (parsed.path or '/').startswith(path_prefix):
        raise ValueError('target path is not allowed')
    return parsed.geturl()


class _AllowlistedRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, allowed_hosts, path_prefix=None):
        self.allowed_hosts = allowed_hosts
        self.path_prefix = path_prefix

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _validate_upstream_url(newurl, self.allowed_hosts, self.path_prefix)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        # v15.064：健康檢查端點，前端啟動後背景呼叫以 warm up Render（冷啟動 30-60s）
        if parsed.path == '/health':
            self._send_json({'ok': True, 'service': 'portfolio-tracker-backend', 'build': BUILD})
        elif parsed.path == '/proxy':
            self._proxy(parsed)
        elif parsed.path == '/fetch-sheet':
            self._fetch_sheet(parsed)
        elif parsed.path == '/yfundamentals':
            self._fundamentals(parsed)
        else:
            super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == '/update-symbols':
            self._update_symbols()
        elif parsed.path == '/update-cache':
            self._update_cache()
        else:
            self.send_error(404)

    def _update_symbols(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            symbols = json.loads(self.rfile.read(length))
            if not GITHUB_TOKEN:
                self._send_json({'error': 'GITHUB_TOKEN not configured'}, 500); return
            github_update_symbols(symbols)
            self._send_json({'ok': True})
        except Exception as e:
            self._send_json({'error': str(e)}, 500)

    def _update_cache(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            cache_data = json.loads(self.rfile.read(length))
            if not GITHUB_TOKEN:
                self._send_json({'error': 'GITHUB_TOKEN not configured'}, 500); return
            github_update_cache(cache_data)
            self._send_json({'ok': True})
        except Exception as e:
            self._send_json({'error': str(e)}, 500)

    def _send_json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _proxy(self, parsed):
        params = urllib.parse.parse_qs(parsed.query)
        target = params.get('url', [''])[0]
        if not target:
            self.send_error(400, 'Missing url parameter'); return
        try:
            safe_target = _validate_upstream_url(target, YAHOO_PROXY_HOSTS)
            req = urllib.request.Request(safe_target, headers={
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
                              ' AppleWebKit/537.36 (KHTML, like Gecko)'
                              ' Chrome/124.0 Safari/537.36',
                'Accept': 'application/json, */*',
                'Accept-Language': 'en-US,en;q=0.9',
            })
            with _open_upstream(req, _AllowlistedRedirectHandler(YAHOO_PROXY_HOSTS)) as resp:
                body = resp.read(MAX_UPSTREAM_BYTES + 1)
            if len(body) > MAX_UPSTREAM_BYTES:
                raise ValueError('upstream response is too large')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
        except ValueError as e:
            self._send_json({'error': str(e)}, 403)
        except Exception as e:
            self.send_error(502, str(e))

    def _fetch_sheet(self, parsed):
        params = urllib.parse.parse_qs(parsed.query)
        target = params.get('url', [''])[0]
        if not target:
            self.send_error(400, 'Missing url parameter'); return
        try:
            safe_target = _validate_upstream_url(target, SHEET_HOSTS, '/spreadsheets/')
            req = urllib.request.Request(safe_target, headers={
                'User-Agent': 'portfolio-tracker-backend',
                'Accept': 'text/csv,text/plain;q=0.9,*/*;q=0.1',
            })
            with _open_upstream(req, _AllowlistedRedirectHandler(SHEET_HOSTS, '/spreadsheets/')) as resp:
                body = resp.read(MAX_UPSTREAM_BYTES + 1)
            if len(body) > MAX_UPSTREAM_BYTES:
                raise ValueError('sheet response is too large')
            self.send_response(200)
            self.send_header('Content-Type', 'text/csv; charset=utf-8')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
        except ValueError as e:
            self._send_json({'error': str(e)}, 403)
        except Exception as e:
            self._send_json({'error': str(e)}, 502)

    def _fundamentals(self, parsed):
        params = urllib.parse.parse_qs(parsed.query)
        symbol = params.get('symbol', [''])[0].upper()
        if not symbol:
            self.send_error(400, 'Missing symbol parameter'); return
        self._send_json(get_fundamentals(symbol))

    def log_message(self, fmt, *args):
        pass

if __name__ == '__main__':
    with http.server.ThreadingHTTPServer(('0.0.0.0', PORT), Handler) as srv:
        print(f'Server running: http://localhost:{PORT}')
        srv.serve_forever()
