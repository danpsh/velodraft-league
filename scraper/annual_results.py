#!/usr/bin/env python3
"""
Annual League results from ProCyclingStats (PCS).

Writes the top 10 of every race and stage on the Annual League schedule to
data/annual-<year>-results.json, which every league's dashboard reads.

PCS blocks GitHub's servers, so requests go through ScraperAPI when the
SCRAPER_API_KEY secret is set (the same arrangement as the original VeloDraft
Tour scraper). Every run has a hard cap on requests so a mistake cannot drain
the monthly allowance.

Modes (MODE environment variable)
  daily    (default) Fetch only what could have a new result: races on or just
           after their dates that are not finished in the results file.
  compare  Fetch a past season and compare it with a results spreadsheet kept
           by hand. Used to prove the scraper. Writes nothing to data/.

Rules carried over from the original league
  - One row per one-day race, and one row per stage of a stage race.
  - Team time trials are not scored.
  - Only the top 10 are kept.
"""
import datetime
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse

try:
    from selectolax.lexbor import LexborHTMLParser as HTMLParser
except Exception:  # older selectolax
    from selectolax.parser import HTMLParser

try:
    from curl_cffi import requests as http
except Exception:  # pragma: no cover - plain requests is enough off GitHub
    import requests as http

MODE = os.environ.get("MODE", "daily").strip().lower()
YEAR = int(os.environ.get("YEAR", "2027"))
RACES_FILE = os.environ.get("RACES_FILE", f"data/annual-{YEAR}-races.json")
RESULTS_FILE = os.environ.get("RESULTS_FILE", f"data/annual-{YEAR}-results.json")
COMPARE_XLSX = os.environ.get("COMPARE_XLSX", "tests/fixtures/annual-2026-results.xlsx")
CACHE_DIR = os.environ.get("CACHE_DIR", "").strip()
MAX_REQUESTS = int(os.environ.get("MAX_REQUESTS", "12"))
MAX_FAILURES = int(os.environ.get("MAX_FAILURES", "40"))  # failed attempts before a run gives up
# ScraperAPI charges 1 credit for an ordinary request and 10 for one sent
# through its premium (residential) proxies. PREMIUM: "off" = ordinary only;
# "fallback" = ordinary first, premium if that fails; "always" = premium only.
PREMIUM = os.environ.get("PREMIUM", "off").strip().lower() or "off"
MAX_CREDITS = int(os.environ.get("MAX_CREDITS", str(MAX_REQUESTS * (1 if PREMIUM == "off" else 10))))
ONLY = [s.strip() for s in os.environ.get("ONLY", "").split(",") if s.strip()]  # race slugs, for testing
SCRAPER_API_KEY = os.environ.get("SCRAPER_API_KEY", "").strip()
TODAY = datetime.date.fromisoformat(os.environ["TODAY"]) if os.environ.get("TODAY") else datetime.datetime.now(datetime.timezone.utc).date()
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], start=1)}
TOP = 10
PROBES = [("paris-nice", "prologue"), ("paris-nice", 9), ("tour-de-suisse", 12)] if not ONLY else []

requests_made = 0   # answered requests: the ones ScraperAPI counts
failures = 0        # attempts that got no usable answer (not counted by ScraperAPI)
credits = 0         # what ScraperAPI says the answered requests cost


class OutOfBudget(Exception):
    pass


class FetchFailed(IOError):
    """One page could not be fetched after several tries. The run carries on."""


class NotFound(Exception):
    pass


# ---------- names ----------

# Letters that do not split into a base letter plus an accent.
TRANSLIT = str.maketrans({"ø": "o", "Ø": "O", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ł": "l", "Ł": "L",
                          "ß": "ss", "đ": "d", "Đ": "D", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ı": "i"})


def key(name):
    """The form names are matched under: the same as norm() in js/annual-engine.js."""
    s = unicodedata.normalize("NFD", str(name).translate(TRANSLIT))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", re.sub(r"[-'\u2019`]", " ", s.lower())).strip()


def rider_name(href, text):
    """A rider's display name, "First Last", from a PCS link.

    PCS shows names last-name-first ("Pogačar Tadej"), while the link address
    is first-name-first without accents ("rider/tadej-pogacar"). We keep PCS's
    spelling and accents but put the words in the address's order. If the two
    do not line up, we fall back to the address ("Tadej Pogacar"), which
    matches the same way.
    """
    m = re.search(r"rider/([^/?#\"]+)", href or "")
    if not m:
        return ""
    # PCS adds a digit to tell namesakes apart ("matthew-fox2"): not part of the name.
    slug_tokens = [t for t in (re.sub(r"\d+$", "", t) for t in m.group(1).lower().split("-")) if t]
    shown = [t for t in re.sub(r"\s+", " ", text or "").strip().split(" ") if t]
    positions = []
    for token in shown:
        parts = key(token).split(" ")
        try:
            positions.append(min(slug_tokens.index(p) for p in parts))
        except ValueError:
            positions = None
            break
    if positions and shown:
        ordered = [t for _, _, t in sorted(zip(positions, range(len(shown)), shown))]
        # ALL-CAPS surnames (older PCS pages) become Title Case.
        return " ".join(t.title() if (t.isupper() and len(t) > 1) else t for t in ordered)
    return " ".join(t.capitalize() for t in slug_tokens)


# ---------- fetching ----------

def fetch(path):
    """Fetch one PCS page. Uses the cache if there is one. Raises NotFound for
    a page PCS does not have, OutOfBudget when the run's cap is reached."""
    global requests_made, failures, credits
    cache_file = None
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
        cache_file = os.path.join(CACHE_DIR, re.sub(r"[^a-z0-9-]+", "_", path.lower()) + ".html")
        if os.path.exists(cache_file):
            with open(cache_file, encoding="utf-8") as f:
                return f.read()
    if requests_made >= MAX_REQUESTS:
        raise OutOfBudget(f"request cap of {MAX_REQUESTS} reached")
    if failures >= MAX_FAILURES:
        raise OutOfBudget(f"{failures} failed attempts: giving up on this run")
    full = "https://www.procyclingstats.com/" + path
    # Which kinds of request to try, in order.
    if not SCRAPER_API_KEY:
        plan = ["direct"] * 3
    elif PREMIUM == "always":
        plan = ["premium"] * 3
    elif PREMIUM == "fallback":
        plan = ["ordinary", "premium", "premium"]
    else:
        plan = ["ordinary"] * 3
    last = None
    for attempt, kind in enumerate(plan):
        price = 10 if kind == "premium" else 1
        if SCRAPER_API_KEY and credits + price > MAX_CREDITS:
            raise OutOfBudget(f"credit cap of {MAX_CREDITS} reached ({credits} used)")
        if kind == "direct":
            target = full
            headers = {"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", "Referer": "https://www.procyclingstats.com/"}
        else:
            query = {"api_key": SCRAPER_API_KEY, "url": full, "country_code": "us"}
            if kind == "premium":
                query["premium"] = "true"
            target = "https://api.scraperapi.com/?" + urllib.parse.urlencode(query)
            headers = {"User-Agent": UA}
        try:
            kwargs = {"headers": headers, "timeout": 90}
            if http.__name__.startswith("curl_cffi"):
                kwargs["impersonate"] = "chrome"
            r = http.get(target, **kwargs)
            if r.status_code in (200, 404):
                requests_made += 1
                if kind != "direct":
                    cost = str(r.headers.get("sa-credit-cost", "")).strip()
                    spent = int(cost) if cost.isdigit() else price
                    credits += spent
                    print(f"    fetched {path} ({kind}, {spent} credit{'s' if spent != 1 else ''}, HTTP {r.status_code})")
                if r.status_code == 404:
                    raise NotFound(path)
                if cache_file:
                    with open(cache_file, "w", encoding="utf-8") as f:
                        f.write(r.text)
                return r.text
            said = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", r.text or ""))[:160].strip()
            last = f"{kind}: HTTP {r.status_code}" + (f" ({said})" if said else "")
            if r.status_code in (401, 403) and SCRAPER_API_KEY:
                raise RuntimeError(f"ScraperAPI refused the request ({last}). Stopping.")
        except (NotFound, RuntimeError):
            raise
        except Exception as e:  # network hiccup: try again
            last = f"{kind}: " + (str(e).replace(SCRAPER_API_KEY, "***") if SCRAPER_API_KEY else str(e))
        failures += 1
        if failures >= MAX_FAILURES:
            break
        time.sleep(4 * (attempt + 1))
    raise FetchFailed(f"could not fetch {path}: {last}")


# ---------- parsing ----------

def parse_page(html):
    """Returns {title, is_ttt, date, names}: `names` is the finishing order of
    the first results table with at least ten riders (the day's result)."""
    tree = HTMLParser(html)
    title_node = tree.css_first("title")
    title = title_node.text(strip=True) if title_node else ""
    heading = " ".join(n.text(strip=True) for n in tree.css("h1, .page-title, .title")[:4])
    is_ttt = bool(re.search(r"\(TTT\)|team time trial", title + " " + heading, re.I))
    names = []
    tables = 0
    for table in tree.css("table.results"):
        tables += 1
        found, seen = [], set()
        for row in (table.css_first("tbody") or table).css("tr"):
            link = row.css_first('a[href*="rider/"]')
            if not link:
                continue
            name = rider_name(link.attributes.get("href", ""), link.text(strip=True))
            if name and key(name) not in seen:
                seen.add(key(name))
                found.append(name)
        if len(found) >= TOP:
            names = found
            break
    date = None
    # The first "21 January 2026" on the page is the day of the race.
    for m in re.finditer(r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})", tree.body.text(separator=" ") if tree.body else html):
        if m.group(2).lower() in MONTHS and 1 <= int(m.group(1)) <= 31:
            date = datetime.date(int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1))).isoformat()
            break
    return {"title": title, "is_ttt": is_ttt, "date": date, "names": names, "tables": tables}


def page_path(race, year, stage):
    """stage: 'result' for a one-day race, 'prologue', or a stage number."""
    if stage == "result":
        return f"race/{race['slug']}/{year}/result"
    if stage == "prologue":
        return f"race/{race['slug']}/{year}/prologue"
    return f"race/{race['slug']}/{year}/stage-{stage}"


def stage_label(stage):
    if stage == "result":
        return "One day race"
    return "Prologue" if stage == "prologue" else f"Stage {stage}"


def get_stage(race, year, stage):
    """Returns ('ok', page) with a top 10, ('ttt', page), ('none', page) when
    the page exists but has no result yet, ('missing', None) when there is no
    such page, or ('unreachable', None) when it could not be fetched."""
    try:
        page = parse_page(fetch(page_path(race, year, stage)))
    except NotFound:
        return "missing", None
    except FetchFailed as e:
        print(f"  ! {e}")
        return "unreachable", None
    if page["is_ttt"]:
        return "ttt", page
    if len(page["names"]) >= TOP:
        return "ok", page
    return "none", page


# ---------- daily mode ----------

def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def daily():
    races = load_json(RACES_FILE, {"races": []})["races"]
    data = load_json(RESULTS_FILE, {"year": YEAR, "rows": [], "skipped": [], "complete": []})
    data.setdefault("skipped", [])
    data.setdefault("complete", [])
    before = json.dumps(data, sort_keys=True)
    done = {(r["race"], r["stage"]) for r in data["rows"]} | {(s["race"], s["stage"]) for s in data["skipped"]}

    def record(race, stage, page, fallback_date):
        data["rows"].append({
            "date": page["date"] or fallback_date, "race": race["race"], "stage": stage_label(stage),
            "top10": page["names"][:TOP],
        })
        done.add((race["race"], stage_label(stage)))
        print(f"  + {race['race']} {stage_label(stage)}: {', '.join(page['names'][:3])} ...")

    try:
        for race in races:
            if ONLY and race["slug"] not in ONLY:
                continue
            if race["race"] in data["complete"]:
                continue
            start = datetime.date.fromisoformat(race["start"])
            end = datetime.date.fromisoformat(race["end"])
            if TODAY < start or TODAY > end + datetime.timedelta(days=6):
                continue  # not on yet, or long over (left for a manual run)
            print(f"{race['race']} ({race['start']} to {race['end']})")
            if race["kind"] == "oneday":
                status, page = get_stage(race, YEAR, "result")
                if status == "ok":
                    record(race, "result", page, race["start"])
                    data["complete"].append(race["race"])
                else:
                    print(f"  no result yet ({status})")
                continue
            # Stage race: carry on from the last stage we have.
            numbers = [int(m.group(1)) for r, s in done if r == race["race"] for m in [re.match(r"Stage (\d+)$", s)] if m]
            nxt = max(numbers) + 1 if numbers else 1
            if not numbers and (race["race"], "Prologue") not in done and (race["race"], "no prologue") not in done:
                status, page = get_stage(race, YEAR, "prologue")
                if status == "ok":
                    record(race, "prologue", page, race["start"])
                elif status == "missing":
                    data["skipped"].append({"race": race["race"], "stage": "no prologue"})
                    done.add((race["race"], "no prologue"))
                elif status == "none":
                    print("  prologue has no result yet")
                    continue
                elif status == "unreachable":
                    continue  # try this race again next run
            while True:
                status, page = get_stage(race, YEAR, nxt)
                if status == "ok":
                    if page["date"] and page["date"] > TODAY.isoformat():
                        print(f"  stage {nxt} is dated {page['date']}, after today; ignoring")
                        break
                    record(race, nxt, page, race["start"])
                elif status == "ttt":
                    if page["date"] and page["date"] > TODAY.isoformat():
                        break
                    data["skipped"].append({"race": race["race"], "stage": stage_label(nxt), "why": "team time trial"})
                    done.add((race["race"], stage_label(nxt)))
                    print(f"  stage {nxt} is a team time trial: not scored")
                elif status == "unreachable":
                    break  # try again next run
                else:
                    if TODAY > end and (status == "missing" or nxt > 1):
                        data["complete"].append(race["race"])
                        print(f"  finished after stage {nxt - 1}")
                    else:
                        print(f"  stage {nxt}: no result yet ({status})")
                    break
                nxt += 1
    except OutOfBudget as e:
        print(f"STOPPED: {e}. The next run carries on from here.")

    data["rows"].sort(key=lambda r: (r["date"], r["race"], r["stage"]))
    if json.dumps(data, sort_keys=True) != before:
        data["updated"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        with open(RESULTS_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
            f.write("\n")
        print(f"Wrote {RESULTS_FILE}: {len(data['rows'])} rows.")
    else:
        print("Nothing new.")
    print(f"Requests used this run: {requests_made} of {MAX_REQUESTS}; credits {credits} of {MAX_CREDITS}; failed attempts {failures}")


# ---------- compare mode ----------

def compare():
    from openpyxl import load_workbook
    races = {r["race"]: r for r in load_json(RACES_FILE, {"races": []})["races"]}
    sheet = load_workbook(COMPARE_XLSX, read_only=True, data_only=True).worksheets[0]
    expected = {}  # race -> {stage label -> (date, [names])}
    for row in list(sheet.iter_rows(values_only=True))[1:]:
        if not row or not row[1]:
            continue
        date = row[0].date().isoformat() if hasattr(row[0], "date") else str(row[0])
        label = str(row[2] or "").strip()
        if re.match(r"one day", label, re.I):
            label = "One day race"
        expected.setdefault(str(row[1]).strip(), {})[label] = (date, [str(n).strip() for n in row[3:3 + TOP] if n])

    same = different = missing = 0
    problems = []
    ttt_checks = []
    name_notes = {}
    try:
        for race_name, stages in expected.items():
            race = races.get(race_name)
            if not race or (ONLY and race["slug"] not in ONLY):
                if not race:
                    problems.append(f"{race_name}: not in the race list")
                continue
            wanted = []
            for label in stages:
                if label == "One day race":
                    wanted.append(("result", label))
                elif label == "Prologue":
                    wanted.append(("prologue", label))
                else:
                    wanted.append((int(label.split()[1]), label))
            # Stage numbers the spreadsheet skips should turn out to be team time trials.
            numbers = sorted(s for s, _ in wanted if isinstance(s, int))
            gaps = [n for n in range(1, (numbers[-1] if numbers else 0) + 1) if n not in numbers]
            for stage, label in wanted:
                status, page = get_stage(race, YEAR, stage)
                print(f"{race_name} {label}: {status} (requests {requests_made}, failed attempts {failures})")
                exp_date, exp_names = stages[label]
                if status != "ok":
                    missing += 1
                    extra = f" title={page['title']!r} tables={page['tables']} riders={len(page['names'])}" if page else ""
                    problems.append(f"{race_name} {label}: got '{status}' from {page_path(race, YEAR, stage)}{extra}")
                    continue
                got = page["names"][:TOP]
                for g, e in zip(got, exp_names):
                    if key(g) == key(e) and g != e:
                        name_notes[e] = g
                if [key(n) for n in got] == [key(n) for n in exp_names] :
                    same += 1
                    if page["date"] != exp_date:
                        problems.append(f"{race_name} {label}: same top 10, but dated {page['date']} (spreadsheet says {exp_date})")
                else:
                    different += 1
                    diffs = [f"{i + 1}. {g!r} vs {e!r}" for i, (g, e) in enumerate(zip(got, exp_names)) if key(g) != key(e)]
                    problems.append(f"{race_name} {label}: top 10 differs: " + "; ".join(diffs[:10]))
            for n in gaps:
                status, page = get_stage(race, YEAR, n)
                ttt_checks.append(f"{race_name} Stage {n} (not in the spreadsheet): scraper says '{status}'" + (f", title={page['title']!r}" if page else ""))
        # What does ProCyclingStats answer for a page that does not exist? The
        # daily run relies on telling "no such stage" from "no result yet".
        for slug, stage in PROBES:
            status, page = get_stage({"slug": slug}, YEAR, stage)
            ttt_checks.append(f"probe {slug} {stage_label(stage)} (should not exist): scraper says '{status}'"
                              + (f", title={page['title']!r} tables={page['tables']} riders={len(page['names'])}" if page else ""))
    except OutOfBudget as e:
        problems.append(f"STOPPED EARLY: {e}")

    print("\n===== COMPARISON WITH", COMPARE_XLSX, "=====")
    print(f"rows identical: {same}   rows different: {different}   rows not found: {missing}   of {sum(len(s) for s in expected.values())}")
    print(f"requests used: {requests_made} of {MAX_REQUESTS}   credits: {credits} of {MAX_CREDITS}   failed attempts: {failures}")
    print("\n-- stages the spreadsheet leaves out, and probes --")
    for line in ttt_checks:
        print("  " + line)
    print("\n-- problems --")
    for line in problems:
        print("  " + line)
    print(f"\n-- same rider, different spelling ({len(name_notes)}; these still match) --")
    for e, g in list(sorted(name_notes.items()))[:40]:
        print(f"  spreadsheet {e!r}  scraper {g!r}")
    if different or missing:
        sys.exit(1)


if __name__ == "__main__":
    sys.stdout.reconfigure(line_buffering=True)
    print(f"mode={MODE} year={YEAR} today={TODAY} cap={MAX_REQUESTS} credits_cap={MAX_CREDITS} premium={PREMIUM} via={'ScraperAPI' if SCRAPER_API_KEY else 'direct'} cache={CACHE_DIR or 'off'}")
    if os.environ.get("GITHUB_ACTIONS") and not SCRAPER_API_KEY:
        # ProCyclingStats blocks GitHub's servers, so without the key every
        # request would fail. Stop before making any.
        print("No SCRAPER_API_KEY secret is set for this repository, so nothing was fetched.")
        print("Add it under Settings > Secrets and variables > Actions, then run this again.")
        sys.exit(1)
    if MODE == "compare":
        compare()
    else:
        daily()
