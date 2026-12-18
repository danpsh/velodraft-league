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
# What a page costs. ProCyclingStats is a "protected" site to ScraperAPI, so an
# ordinary request costs 10 credits, not 1 (measured on 30 Nov 2026: 70 credits
# for 7 pages). The real charge is read from ScraperAPI's answer when it gives
# one; these are only the estimates used to stop before a cap is crossed.
# PREMIUM: "off" = ordinary only; "fallback" = ordinary first, premium if that
# fails; "always" = premium only.
PREMIUM = os.environ.get("PREMIUM", "off").strip().lower() or "off"
# ScraperAPI gets through to ProCyclingStats in bursts: a handful of pages, then
# an hour of failures (seen twice on 30 Nov 2026). A patient run waits out the
# failures instead of giving up: PATIENT_MINUTES is how long the whole run may
# keep trying, WAIT_AFTER_FAILURE how long it pauses after a failed try, and
# PACE_SECONDS how long it rests after each page it does get.
PATIENT_MINUTES = int(os.environ.get("PATIENT_MINUTES", "0") or 0)
WAIT_AFTER_FAILURE = int(os.environ.get("WAIT_AFTER_FAILURE", "600") or 600)
PACE_SECONDS = int(os.environ.get("PACE_SECONDS", "0") or 0)
STARTED = time.time()
CREDITS_ORDINARY = int(os.environ.get("CREDITS_ORDINARY", "10"))
CREDITS_PREMIUM = int(os.environ.get("CREDITS_PREMIUM", "20"))
MAX_CREDITS = int(os.environ.get("MAX_CREDITS", str(MAX_REQUESTS * CREDITS_ORDINARY)))
ONLY = [s.strip() for s in os.environ.get("ONLY", "").split(",") if s.strip()]  # race slugs, for testing
SCRAPER_API_KEY = os.environ.get("SCRAPER_API_KEY", "").strip()
TODAY = datetime.date.fromisoformat(os.environ["TODAY"]) if os.environ.get("TODAY") else datetime.datetime.now(datetime.timezone.utc).date()
HOUR = int(os.environ["HOUR"]) if os.environ.get("HOUR") else datetime.datetime.now(datetime.timezone.utc).hour  # UTC
# A race is not asked about on its own day until this hour (UTC): most finish in
# the European afternoon. A race marked "finish": "early" (Australia) can be
# asked about any time that day; one marked "late" (Canada) only the day after.
AFTERNOON_HOUR = 14
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], start=1)}
TOP = 10
PROBES = [("paris-nice", "prologue"), ("paris-nice", 9), ("tour-de-suisse", 12)] if not ONLY else []
# Grand Tours also get their own feed for the Grand Tour leagues, from the same
# stage pages (no extra pages): stage top 12, GC top 10, the three jerseys'
# top 3, and who left the race (DNF, DNS…). Plus the start list, fetched once
# a day (evening run) in the days before stage 1.
GT_GAMES = {"giro-d-italia": "giro", "tour-de-france": "tour", "vuelta-a-espana": "vuelta"}
GT_FEED = os.environ.get("GT_FEED", "data/gt-{year}-{game}.json")
GT_TOP = 12
STARTLIST_DAYS_BEFORE = 4
OUT_OF_RACE = {"DNF", "DNS", "OTL", "DSQ", "DSG"}

# The UCI Points League: every rider's UCI points this season, from PCS's
# "season individual" UCI ranking (UCI points summed from Jan 1), 100 riders a
# page. Refreshed once a week, on an evening run, from the day after the
# season's first race: UCI_PAGES pages (top 500) = 50 credits a week.
UCI_FILE = os.environ.get("UCI_FILE", "data/uci-{year}.json")
UCI_PAGES = int(os.environ.get("UCI_PAGES", "5"))
UCI_EVERY_DAYS = 7
UCI_PATH = "rankings/me/uci-season-individual"


def uci_page_path(page):
    """Page 1 is riders 1-100, page 2 riders 101-200, and so on. Only the
    rankings.php form of the address pages (checked Dec 18, 2026: page=3
    starts at rank 201; "rankings/me/...?page=2" shows page 1 again)."""
    return UCI_PATH if page == 1 else f"rankings.php?p=me&s=uci-season-individual&page={page}&filter=Filter"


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


def same_rider(a, b):
    """Whether two spellings name the same rider: the same key, or a longer and
    a shorter form of one name ("Ivo Oliveira", "Ivo Emanuel Alves Oliveira"):
    same first name, and every word of the shorter, at least two, in the longer.
    The same rule as sameRider() in js/annual-engine.js."""
    ka, kb = key(a).split(" "), key(b).split(" ")
    if ka == kb:
        return True
    small, big = (ka, kb) if len(ka) <= len(kb) else (kb, ka)
    return ka[0] == kb[0] and 2 <= len(small) < len(big) and all(w in big for w in small)


def same_top(got, expected):
    return len(got) == len(expected) and all(same_rider(g, e) for g, e in zip(got, expected))


LOWER_PARTICLES = {"van", "der", "den", "ten", "ter", "von"}


def nice_case(token):
    """An ALL-CAPS surname word in ordinary writing: POGAČAR -> Pogačar,
    VAN -> van, MCNULTY -> McNulty. Words that are not all capitals are left alone."""
    if not (token.replace("ß", "").isupper() and len(token) > 1):  # ß has no capital
        return token
    if token.lower() in LOWER_PARTICLES:
        return token.lower()
    word = token.title()
    if word.startswith("Mc") and len(word) > 3:
        word = "Mc" + word[2].upper() + word[3:]
    return word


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
        # PCS writes surnames in capitals. A part of the name that is in the
        # address but not shown ("Oliveira" for "ivo-emanuel-alves-oliveira")
        # is kept, spelled as in the address: dropping it once turned Ivo
        # Oliveira into "Ivo Emanuel Alves". Scoring matches the longer form
        # to a shorter one (same_rider below).
        words = [(p, i, nice_case(t)) for i, (p, t) in enumerate(zip(positions, shown))]
        covered = {slug_tokens.index(part) for t in shown for part in key(t).split(" ") if part in slug_tokens}
        words += [(p, len(shown) + p, t.capitalize()) for p, t in enumerate(slug_tokens) if p not in covered]
        return " ".join(t for _, _, t in sorted(words))
    return " ".join(t.capitalize() for t in slug_tokens)


# ---------- fetching ----------

def fetch(path, tries=3):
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
    if failures >= MAX_FAILURES and not PATIENT_MINUTES:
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
    attempt = 0
    while True:
        kind = plan[min(attempt, len(plan) - 1)]
        price = CREDITS_PREMIUM if kind == "premium" else CREDITS_ORDINARY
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
        clock = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M:%S")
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
                    print(f"    {clock} fetched {path} ({kind}, {spent} credit{'s' if spent != 1 else ''}, HTTP {r.status_code})")
                if r.status_code == 404:
                    raise NotFound(path)
                if cache_file:
                    with open(cache_file, "w", encoding="utf-8") as f:
                        f.write(r.text)
                if PACE_SECONDS:
                    time.sleep(PACE_SECONDS)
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
        attempt += 1
        if PATIENT_MINUTES and tries > 1:
            # Wait the failures out, for as long as the run has time.
            if time.time() - STARTED + WAIT_AFTER_FAILURE > PATIENT_MINUTES * 60:
                raise OutOfBudget(f"no time left to wait for {path} ({failures} failed tries; last: {last[:60]})")
            print(f"    {clock} no luck with {path}; trying again in {WAIT_AFTER_FAILURE // 60} min")
            time.sleep(WAIT_AFTER_FAILURE)
            continue
        if attempt >= min(tries, len(plan)) or failures >= MAX_FAILURES:
            break
        time.sleep(4 * attempt)
    raise FetchFailed(f"could not fetch {path}: {last}")


def allowance():
    """Prints how much of the month's ScraperAPI allowance is used, and returns
    the credits left (None if ScraperAPI does not say). Asking is free."""
    if not SCRAPER_API_KEY:
        return None
    try:
        r = http.get("https://api.scraperapi.com/account?" + urllib.parse.urlencode({"api_key": SCRAPER_API_KEY}), timeout=30)
        info = r.json()
        used, limit = int(info["requestCount"]), int(info["requestLimit"])
        print(f"ScraperAPI allowance: {used} of {limit} credits used, {limit - used} left"
              + (f"; failed requests: {info['failedRequestCount']}" if "failedRequestCount" in info else ""))
        return limit - used
    except Exception as e:
        print("ScraperAPI allowance: could not be read (" + type(e).__name__ + ")")
        return None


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
            name = rider_name(link.attributes.get("href", ""), link.text(separator=" ", strip=True))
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
    return {"title": title, "is_ttt": is_ttt, "date": date, "names": names, "tables": tables, "gt": parse_gt(tree)}


def parse_uci_ranking(html):
    """[(rank, name, team, points)] from a UCI season ranking page."""
    tree = HTMLParser(html)
    out = []
    for table in tree.css("table.basic"):
        heads = [h.text(strip=True).lower() for h in table.css("thead th")]
        if "points" not in heads:
            continue
        col = heads.index("points")
        for row in (table.css_first("tbody") or table).css("tr"):
            cells = row.css("td")
            link = row.css_first('a[href*="rider/"]')
            if not link or len(cells) <= col:
                continue
            rank_text = cells[0].text(strip=True)
            points_text = cells[col].text(strip=True).replace(",", "")
            if not rank_text.isdigit() or not re.fullmatch(r"\d+(\.\d+)?", points_text):
                continue
            team_link = row.css_first('a[href*="team/"]')
            out.append((int(rank_text), rider_name(link.attributes.get("href", ""), link.text(separator=" ", strip=True)),
                        team_link.text(strip=True) if team_link else "", float(points_text)))
        if out:
            break
    return out


def uci_due(data, races):
    """Whether the weekly UCI refresh should run today."""
    starts = sorted(r["start"] for r in races if r.get("start", "").startswith(str(YEAR)))
    if not starts or TODAY <= datetime.date.fromisoformat(starts[0]):
        return False  # no points before the season's first race is over
    if HOUR < AFTERNOON_HOUR:
        return False  # evening runs only
    last = (data.get("dates") or [None])[-1]
    return not last or (TODAY - datetime.date.fromisoformat(last)).days >= UCI_EVERY_DAYS


def uci_refresh(races):
    """Fetches the UCI season ranking and adds this week to data/uci-YEAR.json.
    All pages or nothing, so a week's numbers are never half old, half new."""
    if UCI_PAGES <= 0:
        return
    path = UCI_FILE.format(year=YEAR)
    data = load_json(path, {"season": YEAR, "dates": [], "riders": []})
    if not uci_due(data, races):
        return
    rows = []
    for page in range(1, UCI_PAGES + 1):
        try:
            got = parse_uci_ranking(fetch(uci_page_path(page)))
        except NotFound:
            break
        except FetchFailed as e:
            print(f"UCI ranking page {page} failed ({str(e)[-80:]}); trying again next run.")
            return
        expected_first = (page - 1) * 100 + 1
        if got and got[0][0] != expected_first:
            print(f"UCI ranking page {page} starts at rank {got[0][0]}, not {expected_first}: not saved.")
            return
        rows += got
        if len(got) < 100 or (got and got[-1][3] <= 0):
            break
    if not rows:
        print("UCI ranking: no riders on the page yet.")
        return
    week = len(data["dates"])
    by_key = {key(r["name"]): r for r in data["riders"]}
    seen = set()
    for _, name, team, points in rows:
        k = key(name)
        if not k or k in seen:
            continue
        seen.add(k)
        r = by_key.get(k)
        if not r:
            r = by_key[k] = {"name": name, "team": team, "points": 0, "w": [0] * week}
        r.update(name=name, team=team, points=points)
    for r in by_key.values():
        # A rider who dropped out of the top pages keeps his last total.
        r["w"] = (r.get("w") or [])[:week] + [0] * max(0, week - len(r.get("w") or []))
        r["w"].append(r["points"])
    data["dates"].append(TODAY.isoformat())
    data["riders"] = sorted(by_key.values(), key=lambda r: -r["points"])
    data["updated"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    print(f"Wrote {path}: {len(rows)} riders ranked, week {week + 1}.")


def table_rows(table):
    """[(rank text, rider name)] for a results table, in order."""
    out = []
    for row in (table.css_first("tbody") or table).css("tr"):
        link = row.css_first('a[href*="rider/"]')
        cells = row.css("td")
        if not link or not cells:
            continue
        name = rider_name(link.attributes.get("href", ""), link.text(separator=" ", strip=True))
        if name:
            out.append((cells[0].text(strip=True), name))
    return out


def parse_gt(tree):
    """A Grand Tour stage page's other tables. PCS puts every classification
    on the stage page, each in its own block: the stage, then the GC and the
    other classifications (their tables have a "Prev." column), then teams.
    The points and mountains tables have a "Pnt" column, points first; the
    youth table does not. Returns {results, gc, points, mountains, youth, out}."""
    tables = tree.css("table.results")
    if not tables:
        return None
    heads = lambda t: [th.text(strip=True) for th in t.css("th")]
    stage_rows = table_rows(tables[0])
    ranked = lambda rows, n: [name for rank, name in rows if rank.isdigit()][:n]
    out = [{"name": name, "status": rank.upper()} for rank, name in stage_rows if rank.upper() in OUT_OF_RACE]
    classes = [t for t in tables[1:] if "Prev." in heads(t)]
    gc = classes[0] if classes else None
    with_pnt = [t for t in classes[1:] if "Pnt" in heads(t)]
    without = [t for t in classes[1:] if "Pnt" not in heads(t)]
    pick = lambda t, n: ranked(table_rows(t), n) if t is not None else []
    return {
        "results": ranked(stage_rows, GT_TOP),
        "gc": pick(gc, 10),
        "points": pick(with_pnt[0] if with_pnt else None, 3),
        "mountains": pick(with_pnt[1] if len(with_pnt) > 1 else None, 3),
        "youth": pick(without[0] if without else None, 3),
        "out": out,
    }


def parse_startlist(html):
    """A race's start list page: [{name, team}] in team order."""
    tree = HTMLParser(html)
    riders, seen = [], set()
    for team_block in tree.css("ul.startlist_v4 > li"):
        team_link = team_block.css_first('.ridersCont a[href*="team/"]')
        team = re.sub(r"\s*\((WT|PRT|CT)\)\s*$", "", team_link.text(strip=True)) if team_link else ""
        for a in team_block.css('.ridersCont ul a[href*="rider/"]'):
            name = rider_name(a.attributes.get("href", ""), a.text(separator=" ", strip=True))
            if name and key(name) not in seen:
                seen.add(key(name))
                riders.append({"name": name, "team": team})
    return riders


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


def can_have_finished(race, day):
    """Could a race or stage held on `day` have a result by now? Asking too
    early costs credits for an empty page."""
    if day < TODAY:
        return True
    if day > TODAY:
        return False
    finish = race.get("finish")
    if finish == "late":
        return False
    return finish == "early" or HOUR >= AFTERNOON_HOUR


def daily():
    races = load_json(RACES_FILE, {"races": []})["races"]
    data = load_json(RESULTS_FILE, {"year": YEAR, "rows": [], "skipped": [], "complete": []})
    data.setdefault("skipped", [])
    data.setdefault("complete", [])
    before = json.dumps(data, sort_keys=True)
    one_day = datetime.timedelta(days=1)

    def have(race):
        """What is already filed for a race: {stage label: date or None}."""
        filed = {r["stage"]: r.get("date") for r in data["rows"] if r["race"] == race["race"]}
        filed.update({k["stage"]: k.get("date") for k in data["skipped"] if k["race"] == race["race"]})
        return filed

    def day_of(race, page, fallback_date):
        """The page's date if it falls within the race, otherwise our own estimate."""
        return page["date"] if page["date"] and race["start"] <= page["date"] <= race["end"] else fallback_date

    gt_feeds = {}

    def gt_feed(race):
        game = GT_GAMES[race["slug"]]
        if game not in gt_feeds:
            path = GT_FEED.format(year=YEAR, game=game)
            feed = load_json(path, {"race": race["race"], "season": YEAR, "startlist": [], "stages": []})
            gt_feeds[game] = (path, feed, json.dumps(feed, sort_keys=True))
        return gt_feeds[game][1]

    def gt_record(race, stage, page, date):
        """Files a Grand Tour stage in its feed (a team time trial has no
        rider result, but its GC and jerseys still count)."""
        if race["slug"] not in GT_GAMES or not isinstance(stage, int) or not page.get("gt"):
            return
        feed = gt_feed(race)
        entry = {"stage": stage, "date": date, **page["gt"]}
        if page["is_ttt"]:
            entry["results"] = []
        feed["stages"] = [s for s in feed["stages"] if s["stage"] != stage] + [entry]
        feed["stages"].sort(key=lambda s: s["stage"])
        outs = ", ".join(f"{o['status']} {o['name']}" for o in entry["out"])
        print(f"    Grand Tour feed: stage {stage}, GC leader {(entry['gc'] or ['?'])[0]}" + (f"; out: {outs}" if outs else ""))

    def record(race, stage, page, fallback_date):
        gt_record(race, stage, page, day_of(race, page, fallback_date))
        data["rows"].append({
            "date": day_of(race, page, fallback_date), "race": race["race"], "stage": stage_label(stage),
            "top10": page["names"][:TOP],
        })
        print(f"  + {race['race']} {stage_label(stage)}: {', '.join(page['names'][:3])} ...")

    def skip(race, label, why=None, date=None):
        entry = {"race": race["race"], "stage": label}
        if why:
            entry["why"] = why
        if date:
            entry["date"] = date
        data["skipped"].append(entry)

    def finish(race, note):
        data["complete"].append(race["race"])
        print(f"  finished ({note})")

    def stage_race(race, start, end):
        while True:
            filed = have(race)
            numbers = [int(m.group(1)) for label in filed for m in [re.match(r"Stage (\d+)$", label)] if m]
            first_contact = not numbers and "Prologue" not in filed and "no prologue" not in filed
            dates = sorted(d for d in filed.values() if d)
            last_day = datetime.date.fromisoformat(dates[-1]) if dates else None
            if last_day and last_day >= end and TODAY >= end:
                return finish(race, "last day filed")
            nxt = max(numbers) + 1 if numbers else 1
            # The next stage is the day after the last one filed (a rest day
            # makes it later still), or the first day of the race.
            expected = last_day + one_day if last_day else start
            if not can_have_finished(race, expected):
                return
            status, page = get_stage(race, YEAR, nxt)
            if status == "unreachable":
                return  # try again next run
            if status in ("ok", "ttt"):
                if page["date"] and page["date"] > TODAY.isoformat():
                    print(f"  stage {nxt} is dated {page['date']}, after today; ignoring")
                    return
                if first_contact:
                    # Did the race open with a prologue the day before stage 1?
                    if page["date"] is None or page["date"] > race["start"]:
                        p_status, p_page = get_stage(race, YEAR, "prologue")
                        if p_status == "unreachable":
                            return
                        if p_status == "ok":
                            record(race, "prologue", p_page, race["start"])
                        else:
                            skip(race, "no prologue")
                    else:
                        skip(race, "no prologue")
                if status == "ok":
                    record(race, nxt, page, expected.isoformat())
                else:
                    gt_record(race, nxt, page, day_of(race, page, expected.isoformat()))
                    skip(race, stage_label(nxt), "team time trial", day_of(race, page, expected.isoformat()))
                    print(f"  stage {nxt} is a team time trial: not scored")
                continue
            # No result for this stage (yet).
            if first_contact and status == "none":
                # Stage 1 exists but is empty: the first day may be a prologue.
                p_status, p_page = get_stage(race, YEAR, "prologue")
                if p_status == "ok":
                    record(race, "prologue", p_page, race["start"])
                elif p_status == "missing":
                    skip(race, "no prologue")
                return
            # A stage that has a page but no result two days on (neutralised,
            # like the 2026 Vuelta's stage 3) is skipped, so it doesn't hold
            # up the stages after it.
            if status == "none" and nxt > 1 and expected + one_day < TODAY and expected < end:
                if page and page.get("gt"):
                    gt_record(race, nxt, {**page, "gt": {**page["gt"], "results": []}}, expected.isoformat())
                skip(race, stage_label(nxt), "no result", expected.isoformat())
                print(f"  stage {nxt}: still no result two days on; skipped")
                continue
            if TODAY > end and (status == "missing" or nxt > 1):
                return finish(race, f"after stage {nxt - 1}")
            print(f"  stage {nxt}: no result yet ({status})")
            return

    def startlists():
        """In the days before a Grand Tour, its start list once a day (the
        evening run): early lists can miss whole teams."""
        if HOUR < 12:
            return
        for race in races:
            if race["slug"] not in GT_GAMES or (ONLY and race["slug"] not in ONLY):
                continue
            start = datetime.date.fromisoformat(race["start"])
            if not (start - datetime.timedelta(days=STARTLIST_DAYS_BEFORE) <= TODAY <= start):
                continue
            feed = gt_feed(race)
            if feed.get("startlistFetched") == TODAY.isoformat():
                continue
            try:
                riders = parse_startlist(fetch(f"race/{race['slug']}/{YEAR}/startlist"))
            except (NotFound, FetchFailed) as e:
                print(f"{race['race']} start list: not fetched ({str(e)[:80]})")
                continue
            if len(riders) >= 20:
                feed["startlist"] = riders
                feed["startlistFetched"] = TODAY.isoformat()
                print(f"{race['race']} start list: {len(riders)} riders")
            else:
                print(f"{race['race']} start list: only {len(riders)} riders on the page; kept the old one")

    try:
        startlists()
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
                if not can_have_finished(race, start):
                    print("  not asked yet: too early in the day")
                    continue
                status, page = get_stage(race, YEAR, "result")
                if status == "ok":
                    record(race, "result", page, race["start"])
                    finish(race, "one-day race")
                else:
                    print(f"  no result yet ({status})")
                continue
            stage_race(race, start, end)
    except OutOfBudget as e:
        print(f"STOPPED: {e}. The next run carries on from here.")

    try:
        uci_refresh(races)
    except OutOfBudget as e:
        print(f"UCI ranking not refreshed: {e}. The next evening run tries again.")

    for path, feed, was in gt_feeds.values():
        if json.dumps(feed, sort_keys=True) != was:
            feed["updated"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
            os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(feed, f, ensure_ascii=False, indent=1)
                f.write("\n")
            print(f"Wrote {path}: {len(feed['startlist'])} riders on the start list, {len(feed['stages'])} stages.")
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


# ---------- probe mode ----------

def dump(path, html):
    """Prints the shape of a page: its headings, and where its team and rider
    links sit. For writing a reader for a kind of page not seen before."""
    tree = HTMLParser(html)
    title = tree.css_first("title")
    print(f"DUMP {path}: {len(html)} characters, title={title.text(strip=True) if title else None!r}")
    print("  headings:", [n.text(strip=True)[:40] for n in tree.css("h1, h2, h3, h4")][:30])
    for prefix in ("team/", "rider/"):
        groups = {}
        for a in tree.css(f'a[href^="{prefix}"]'):
            chain, node = [], a.parent
            while node is not None and node.tag not in ("body", "html", "-undef") and len(chain) < 5:
                cls = (node.attributes.get("class") or "").strip().replace(" ", ".")
                chain.append(node.tag + ("." + cls if cls else ""))
                node = node.parent
            groups.setdefault(" < ".join(chain), []).append(f"{a.attributes.get('href')} | {a.text(strip=True)[:40]}")
        print(f"  links to {prefix}: {sum(len(v) for v in groups.values())} in {len(groups)} places")
        for where, links in sorted(groups.items(), key=lambda kv: -len(kv[1]))[:14]:
            print(f"    {len(links):4d} x  {where}")
            for link in links[:3]:
                print(f"            {link}")
    # Each results table: its size, its headers, its first rows, and any row
    # whose rank is not a number (DNF, DNS, OTL, DSQ…).
    # Filter forms (rankings pages page with these).
    for form in tree.css("form")[:4]:
        fields = []
        for f in form.css("select, input"):
            opts = [o.attributes.get("value", "") for o in f.css("option")][:6]
            fields.append(f"{f.attributes.get('name')}={f.attributes.get('value', '')}{opts if opts else ''}")
        print(f"  form action={form.attributes.get('action')!r} method={form.attributes.get('method')!r}: {fields[:14]}")
    tabs = [n.text(strip=True)[:20] for n in tree.css("ul.restabs a, ul.tabs a, .resTab, [data-tab]")][:20]
    print("  tabs:", tabs)
    for i, table in enumerate(tree.css("table")):
        rows = (table.css_first("tbody") or table).css("tr")
        heads = [th.text(strip=True)[:10] for th in table.css("th")][:12]
        cls = table.attributes.get("class") or ""
        parent = table.parent
        holder = (parent.tag + "." + (parent.attributes.get("class") or "").replace(" ", ".")) if parent is not None else ""
        print(f"  table {i} class={cls!r} in {holder[:60]!r}: {len(rows)} rows, headers {heads}")
        for row in rows[:2]:
            print("     ", " | ".join(td.text(strip=True)[:22] for td in row.css("td"))[:160])
        odd = []
        for row in rows:
            cells = row.css("td")
            if not cells:
                continue
            rank = cells[0].text(strip=True)
            link = row.css_first('a[href*="rider/"]')
            if rank and not rank.isdigit() and link:
                odd.append(f"{rank} {link.text(strip=True)}")
        if odd:
            print(f"      not ranked: {len(odd)}: {odd[:12]}")



def probe():
    """Tries a list of ProCyclingStats addresses once each and says what came
    back. For finding the right address of a page; a failed try costs nothing."""
    for path in [p.strip().strip("/") for p in os.environ.get("PROBE_PATHS", "").split(",") if p.strip()]:
        try:
            html = fetch(path, tries=3 if PATIENT_MINUTES else 1)
            if MODE == "dump":
                dump(path, html)
                continue
            if MODE == "gtcheck":
                if path.endswith("/startlist"):
                    riders = parse_startlist(html)
                    print(f"GTCHECK {path}: {len(riders)} riders; first {riders[:3]}; last {riders[-2:]}")
                else:
                    print(f"GTCHECK {path}: " + json.dumps(parse_page(html)["gt"], ensure_ascii=False))
                continue
            page = parse_page(html)
            print(f"PROBE {path}: OK title={page['title']!r} date={page['date']} ttt={page['is_ttt']} "
                  f"tables={page['tables']} riders={len(page['names'])} first={page['names'][:3]}")
        except NotFound:
            print(f"PROBE {path}: 404 not found")
        except FetchFailed as e:
            print(f"PROBE {path}: FAILED {str(e)[-150:]}")
        except OutOfBudget as e:
            print(f"PROBE stopped: {e}")
            break
    print(f"requests used: {requests_made} of {MAX_REQUESTS}   credits: {credits} of {MAX_CREDITS}   failed attempts: {failures}")


# ---------- compare mode ----------

def read_expected():
    """Last season's results sheet as {race: {stage label: (date, [names])}}."""
    from openpyxl import load_workbook
    sheet = load_workbook(COMPARE_XLSX, read_only=True, data_only=True).worksheets[0]
    expected = {}
    for row in list(sheet.iter_rows(values_only=True))[1:]:
        if not row or not row[1]:
            continue
        date = row[0].date().isoformat() if hasattr(row[0], "date") else str(row[0])
        label = str(row[2] or "").strip()
        if re.match(r"one day", label, re.I):
            label = "One day race"
        expected.setdefault(str(row[1]).strip(), {})[label] = (date, [str(n).strip() for n in row[3:3 + TOP] if n])
    return expected


def stage_of(label):
    return "result" if label == "One day race" else "prologue" if label == "Prologue" else int(label.split()[1])


def check_names():
    """One page for every race of last season: is the race's ProCyclingStats
    name right, and does the page read as the results sheet says?

    Pages come through in bursts, so a page that fails goes to the back of the
    queue. A page that keeps failing while others come through is probably a
    wrong name rather than bad luck, and is reported as such."""
    races = {r["race"]: r for r in load_json(RACES_FILE, {"races": []})["races"]}
    expected = read_expected()
    queue, lines, problems = [], [], []
    for race_name, stages in expected.items():
        race = races.get(race_name)
        if not race:
            problems.append(f"{race_name}: not in the race list")
            continue
        if ONLY and race["slug"] not in ONLY:
            continue
        label = next(iter(stages))   # the first row the sheet has for this race
        queue.append({"race": race, "label": label, "fails": 0, "fails_beside_a_success": 0})
    total = len(queue)
    same = different = unread = 0
    deadline = STARTED + PATIENT_MINUTES * 60
    failed_in_a_row = 0
    last_success = 0.0
    stopped = None
    suspects = []
    while queue:
        item = queue.pop(0)
        race, label = item["race"], item["label"]
        path = page_path(race, YEAR, stage_of(label))
        try:
            page = parse_page(fetch(path, tries=1))
        except OutOfBudget as e:
            queue.insert(0, item)
            stopped = str(e)
            break
        except (FetchFailed, NotFound) as e:
            item["fails"] += 1
            if time.time() - last_success < 180:
                item["fails_beside_a_success"] += 1
            failed_in_a_row += 1
            if item["fails_beside_a_success"] >= 3:
                # Three failures right after other pages came through: this is
                # not bad luck. Stop spending time on it.
                suspects.append(item)
                print(f"    giving up on {path}: it fails while other pages come through")
                continue
            queue.append(item)
            clock = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M:%S")
            print(f"    {clock} no luck with {path} (try {item['fails']}); {len(queue)} races still to check")
            if not PATIENT_MINUTES or time.time() + WAIT_AFTER_FAILURE > deadline:
                stopped = "no time left to wait"
                break
            # Right after a success, try the next race at once: the burst may
            # still be on, and this page may simply have the wrong name.
            if failed_in_a_row >= 2 or time.time() - last_success > 180:
                time.sleep(WAIT_AFTER_FAILURE)
            continue
        failed_in_a_row = 0
        last_success = time.time()
        exp_date, exp_names = expected[race["race"]][label]
        got = page["names"][:TOP]
        if page["is_ttt"] or len(got) < TOP:
            unread += 1
            lines.append(f"UNREADABLE  {race['race']} {label}: title={page['title']!r} ttt={page['is_ttt']} tables={page['tables']} riders={len(page['names'])}  [{path}]")
        elif same_top(got, exp_names):
            same += 1
            lines.append(f"same        {race['race']} {label}" + ("" if page["date"] == exp_date else f"  (dated {page['date']}, sheet says {exp_date})"))
        else:
            different += 1
            diffs = [f"{i + 1}. {g!r} vs {e!r}" for i, (g, e) in enumerate(zip(got, exp_names)) if not same_rider(g, e)]
            lines.append(f"DIFFERENT   {race['race']} {label}: " + "; ".join(diffs[:10]) + f"  [{path}]")
        print("  " + lines[-1])

    print("\n===== ONE PAGE PER RACE, AGAINST", COMPARE_XLSX, "=====")
    print(f"races checked: {same + different + unread} of {total}   same: {same}   different: {different}   unreadable: {unread}   probably a wrong name: {len(suspects)}   not fetched: {len(queue)}")
    print(f"requests used: {requests_made} of {MAX_REQUESTS}   credits: {credits} of {MAX_CREDITS}   failed attempts: {failures}")
    if stopped:
        print(f"stopped: {stopped}")
    for line in lines:
        if not line.startswith("same"):
            print("  " + line)
    print("\n-- not fetched (most failures beside a success first: likeliest wrong names) --")
    for item in sorted(suspects + queue, key=lambda i: (-i["fails_beside_a_success"], -i["fails"])):
        print(f"  {item['race']['race']} {item['label']}: failed {item['fails']} times, {item['fails_beside_a_success']} of them right after another page came through  [{page_path(item['race'], YEAR, stage_of(item['label']))}]")
    for line in problems:
        print("  " + line)


def compare():
    races = {r["race"]: r for r in load_json(RACES_FILE, {"races": []})["races"]}
    expected = read_expected()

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
                if same_top(got, exp_names):
                    same += 1
                    if page["date"] != exp_date:
                        problems.append(f"{race_name} {label}: same top 10, but dated {page['date']} (spreadsheet says {exp_date})")
                else:
                    different += 1
                    diffs = [f"{i + 1}. {g!r} vs {e!r}" for i, (g, e) in enumerate(zip(got, exp_names)) if not same_rider(g, e)]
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
    print(f"mode={MODE} year={YEAR} today={TODAY} hour={HOUR} cap={MAX_REQUESTS} credits_cap={MAX_CREDITS} premium={PREMIUM} via={'ScraperAPI' if SCRAPER_API_KEY else 'direct'} cache={CACHE_DIR or 'off'}")
    if os.environ.get("GITHUB_ACTIONS") and not SCRAPER_API_KEY:
        # ProCyclingStats blocks GitHub's servers, so without the key every
        # request would fail. Stop before making any.
        print("No SCRAPER_API_KEY secret is set for this repository, so nothing was fetched.")
        print("Add it under Settings > Secrets and variables > Actions, then run this again.")
        sys.exit(1)
    left = allowance()
    if left is not None and left < MAX_CREDITS:
        # Never plan to spend more than is left.
        MAX_CREDITS = max(0, left)
        print(f"Credit cap for this run lowered to {MAX_CREDITS}.")
    try:
        if MODE in ("probe", "dump", "gtcheck"):
            probe()
        elif MODE == "names":
            check_names()
        elif MODE == "compare":
            compare()
        else:
            daily()
    finally:
        allowance()
