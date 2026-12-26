"""Checks of the job listings (server/jobs.py) with invented answers of the services: python scripts/test_jobs.py
No network and no server; the data is in a temporary folder."""
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import datastore as ds  # noqa: E402
ds.DATA_DIR = tempfile.mkdtemp()
import jobs  # noqa: E402

done = []
clock, calls, closed, broken = [time.time()], [], set(), {}
jobs._now = lambda: clock[0]
iso = lambda days: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(clock[0] - days * 86400))
AID, AKEY, JKEY = "abcd1234", "0123456789abcdef0123456789abcdef", "11111111-2222-3333-4444-555555555555"


def check(name, ok, info=""):
    done.append(bool(ok))
    print("ok  " if ok else "FAIL", name, "" if ok else info)


def service(url, body=None):
    calls.append((url, body))
    for part, e in broken.items():
        if part in url:
            raise e
    if "adzuna" in url:
        c, w = url.split("/jobs/")[1][:2], jobs.urllib.parse.parse_qs(url.split("?")[1])["what"][0].replace(" engineer", "")
        rows = [(f"{c}-{w}-1", f"Senior {w} Engineer", 1), (f"{c}-{w}-2", "Automotive Sales Manager", 1), (f"{c}-{w}-3", f"{w} Intern", 200), ("same", "Battery <strong>Engineer</strong>", 2)]
        return {"results": [{"id": i, "title": t, "company": {"display_name": "Test & Co"}, "location": {"display_name": "Town"}, "description": "Work with <b>CAN</b> &amp; HIL, automotive <script>x</script>",
                             "redirect_url": "https://www.adzuna.co.uk/land/" + i.replace(" ", "-"), "created": iso(d), "salary_min": 50000, "salary_max": 60000, "salary_is_predicted": "0",
                             "contract_time": "full_time"} for i, t, d in rows if i not in closed] + [{"id": "bad", "title": "Bad link", "redirect_url": "javascript:alert(1)"}]}
    return {"jobs": [{"id": 7, "title": "Ingénieur AUTOSAR", "location": "Casablanca", "snippet": "ISO 26262", "type": "Full-time", "link": "https://ma.jooble.org/jdp/7", "company": "Maroc Auto", "updated": iso(1) }]}


jobs._call = service
base = {"on": True, "terms": ["ADAS", "fr: ingénieur"], "skip": ["sales"], "days": 45, "adzuna": {"on": True, "id": AID, "key": AKEY, "countries": ["fr", "de", "xx"]}, "jooble": [{"country": "ma", "key": JKEY}]}
check("without a key nothing is asked", jobs.run() is False and not calls)
jobs.save(base)
check("an update when there are keys", jobs.run() is True)
adz = [u for u, _ in calls if "adzuna" in u]
check("each search in each country, a line with a code only there", len(adz) == 3 and sum("/fr/" in u for u in adz) == 2, adz)
check("Jooble: the country's own address, the words in the body", any(u == f"https://ma.jooble.org/api/{JKEY}" and b["keywords"] == "ADAS" for u, b in calls))
p = jobs.public()["jobs"]
t = [j["title"] for j in p]
check("hidden words, too old and unsafe links are left out", not any("Sales" in x or "Intern" in x or "Bad" in x for x in t), t)
check("the same job is listed once per country", sorted(x["country"] for x in p if x["title"] == "Battery Engineer") == ["de", "fr"], t)
j = next(x for x in p if x["title"] == "Senior ADAS Engineer")
check("clean text, level, subject, salary, the service's site", j["text"].startswith("Work with CAN & HIL") and "<" not in j["text"] and (j["level"], j["spec"], j["type"]) == ("Senior", "ADAS", "Full-time") and j["salary"] == "€50,000 – €60,000" and j["site"].startswith("https://www.adzuna."), j)
fits = lambda title, text="", company="": jobs._fits({"title": title, "text": text, "company": company})
check("only engineering jobs of the car industry", fits("Project Manager Advanced Driver Assistance Systems", company="Bosch Group") and fits("Ingénieur Logiciel Embarqué F/H") and fits("Quality Engineer", "for electric vehicles")
      and not any((fits("Registered Nurse", "vehicle"), fits("Civil Engineer", "Company vehicle provided"), fits("Vehicle Mechanic"), fits("Bid Writer (Automotive / Engineering)"), fits("Structural Engineer", "automotive"))))
check("no key and no search goes to the pages", AKEY not in str(jobs.public()) and AKEY not in str(jobs.admin()) and AID not in str(jobs.admin()) and JKEY not in str(jobs.admin()) and "q" not in j)
n = len(calls)
check("not asked again before its time", jobs.run() is False and len(calls) == n and not jobs.public()["stale"])
jobs.hide(j["id"], True)
check("a hidden listing leaves the page, and stays hidden", j["id"] not in [x["id"] for x in jobs.public()["jobs"]])
clock[0] += jobs.EVERY + 1
closed.add("de-ADAS-1")
check("time for an update", jobs.public()["stale"])
jobs.run()
ids = [x["id"] for x in jobs.admin()["jobs"]]
check("a closed job disappears, a hidden one stays hidden", "ad-de-de-ADAS-1" not in ids and j["id"] not in [x["id"] for x in jobs.public()["jobs"]], ids)
clock[0] += jobs.EVERY + 1
broken["adzuna"] = jobs.Refused("The key was not accepted. Check it and save it again.")
had, n = len(jobs.admin()["jobs"]), len(calls)
jobs.run()
check("a refused key: asked once, told to the admin, the listings stay", sum("adzuna" in u for u, _ in calls[n:]) == 1 and "not accepted" in jobs.admin()["runs"]["adzuna"]["error"] and len(jobs.admin()["jobs"]) == had)
broken.clear()
jobs.save({**base, "adzuna": {"on": True, "id": "", "key": "", "countries": ["fr"]}, "jooble": [{"country": "ma", "key": ""}]})
check("empty fields keep the saved keys; a country removed takes its listings away", jobs._data()["set"]["adzuna"]["key"] == AKEY and jobs._data()["set"]["jooble"][0]["key"] == JKEY and all(x["country"] in ("fr", "ma") for x in jobs.admin()["jobs"]))
jobs.save({**base, "adzuna": {"on": True, "forget": True, "countries": ["fr"]}, "jooble": []})
check("changed settings are tried at once, the same ones are not", jobs.run(60) is False and not jobs.save({**base, "days": 40}) and jobs.run(60) is True and not jobs.save({**base, "days": 40}) and jobs.run(60) is False)
jobs.save({**base, "adzuna": {"on": True, "forget": True, "countries": ["fr"]}, "jooble": []})
check("a deleted key takes everything of its service away", not jobs.admin()["jobs"] and not jobs.admin()["ready"])
for bad in ({**base, "terms": []}, {**base, "jooble": [{"country": "dz", "key": JKEY}]}, {**base, "adzuna": {"on": True, "id": "a b", "key": AKEY}}):
    try:
        jobs.save(bad)
        check("wrong settings are refused", False, bad)
    except ValueError:
        check("wrong settings are refused", True)
jobs.save({**base, "terms": [f"term {i}" for i in range(12)], "adzuna": {**base["adzuna"], "countries": list(jobs.ADZUNA)}, "jooble": []})
clock[0] += jobs.EVERY + 1
n = len(calls)
jobs.run()
first = {u for u, _ in calls[n:]}
clock[0] += jobs.EVERY + 1
n = len(calls)
jobs.run()
check("many searches: a few per update, the next update goes on", len(first) == jobs.BUDGET["adzuna"] and not first & {u for u, _ in calls[n:]} and jobs.admin()["rounds"] == 12)
jobs.save({**base, "on": False})
check("switched off: nothing is shown or asked", not jobs.public()["jobs"] and jobs.run(0) is False)
print(f"\n{sum(done)} of {len(done)} checks passed")
sys.exit(0 if all(done) else 1)
