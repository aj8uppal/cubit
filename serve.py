#!/usr/bin/env python3
# Dev server. no-store keeps the browser from running stale ES modules after
# an edit, which a bare `python3 -m http.server` happily lets happen.
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    print('serving on http://localhost:8048')
    ThreadingHTTPServer(('', 8048), Handler).serve_forever()
