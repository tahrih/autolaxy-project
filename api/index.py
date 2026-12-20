"""Vercel runs this file for the pages and the API: the same server as server/server.py, its data in Supabase (server/cloud.py).
next.config.ts sends the addresses here as ?ax_path=<address>."""
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server"))
import cloud  # noqa: E402
import server  # noqa: E402


BUSY = ('<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>AUTOLAXY</title>'
        '<body style="font-family:system-ui,sans-serif;padding:3rem 1rem;text-align:center;color:#555">'
        '<p>AUTOLAXY is not available at the moment. Please try again in a minute.</p></body></html>')


class handler(server.Handler):
    def parse_request(self):
        if not super().parse_request():
            return False
        u = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qsl(u.query, keep_blank_values=True)
        real = next((v for k, v in q if k == "ax_path"), None)
        if real is not None:
            rest = urllib.parse.urlencode([(k, v) for k, v in q if k != "ax_path"])
            self.path = "/" + urllib.parse.quote(real.lstrip("/"), safe="/:@!$&'()*+,;=~-._") + ("?" + rest if rest else "")
        return True

    def answer(self, action):
        try:
            return action()
        except cloud.CloudError as e:   # never a page made from missing data
            print("cloud:", e, file=sys.stderr, flush=True)
            if self.path.startswith(("/api", "/auth")):
                return self.send_json({"error": "The server is busy. Please try again in a moment."}, 503, [("Retry-After", "5")])
            return self.send_html(BUSY, 503, [("Retry-After", "5")])

    def do_GET(self):
        return self.answer(super().do_GET)

    def do_HEAD(self):
        return self.answer(super().do_HEAD)

    def do_POST(self):
        return self.answer(super().do_POST)

    def do_DELETE(self):
        return self.answer(super().do_DELETE)
