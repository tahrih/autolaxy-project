"""Vercel runs this file for the pages and the API: the same server as server/server.py, its data in Supabase (server/cloud.py).
next.config.ts sends the addresses here as ?ax_path=<address>."""
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server"))
import server  # noqa: E402


class handler(server.CloudHandler):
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
