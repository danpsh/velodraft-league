"""Builds the list of riders on next season's WorldTeams and ProTeams from
ProCyclingStats, for the Annual draft's rider list.

Reads the teams page for the year, then each team's page, and writes
data/annual-<year>-teams.json. The site merges that with last season's points
(data/annual-<year>-riders.json), so this file only says who rides where.

Costs one ScraperAPI request per team plus one for the index: about 35 pages.
Uses the same settings as annual_results.py (SCRAPER_API_KEY, CACHE_DIR,
MAX_REQUESTS, PREMIUM). RIDERS_YEAR picks the season (default 2027).
"""
import datetime
import json
import os
import re
import sys
import time

import annual_results as ar

RIDERS_YEAR = int(os.environ.get("RIDERS_YEAR", "2027"))
OUT_FILE = os.environ.get("TEAMS_FILE", f"data/annual-{RIDERS_YEAR}-teams.json")
LEVELS = {"WT": "WorldTeam", "PRT": "ProTeam", "PT": "ProTeam"}


def team_links(html, year=None):
    """[(address, name, level or None)] from the teams page. The first two
    lists on the page are the WorldTeams and the ProTeams."""
    year = year or RIDERS_YEAR
    tree = ar.HTMLParser(html)
    found, seen = [], set()
    main_lists = 0
    for ul in tree.css("ul.list"):
        links = [a for a in ul.css('a[href^="team/"]') if re.search(rf"-{year}$", a.attributes.get("href", ""))]
        if not links:
            continue
        columns = "columns2" in (ul.attributes.get("class") or "")
        if columns:
            main_lists += 1
        level = {1: "WorldTeam", 2: "ProTeam"}.get(main_lists) if columns else None
        for a in links:
            href = a.attributes["href"]
            if href not in seen:
                seen.add(href)
                found.append((href, a.text(strip=True), level))
    return found


def read_team(html):
    """{name, level, riders: [names]} from one team's page."""
    tree = ar.HTMLParser(html)
    title = tree.css_first("title")
    name = re.sub(r"\s+\d{4}\s*$", "", title.text(strip=True) if title else "").strip()
    h1 = tree.css_first("h1")
    code = re.search(r"\(([A-Z]{2,4})\)", h1.text(strip=True) if h1 else "")
    riders, seen = [], set()
    for a in tree.css('.riderlistcont a[href^="rider/"]'):
        href = a.attributes.get("href", "")
        slug = href.split("rider/", 1)[1].split("/")[0]
        if slug in seen:
            continue
        seen.add(slug)
        rider = ar.rider_name(href, a.text(strip=True))
        if rider:
            riders.append(rider)
    return {"name": name, "level": LEVELS.get(code.group(1)) if code else None, "riders": riders}


def main():
    print(f"rider list for {RIDERS_YEAR}: cap={ar.MAX_REQUESTS} pages, credits_cap={ar.MAX_CREDITS}, cache={ar.CACHE_DIR or 'off'}")
    left = ar.allowance()
    if left is not None and left < ar.MAX_CREDITS:
        ar.MAX_CREDITS = max(0, left)
    teams, missing, index = [], [], []
    try:
        index = team_links(ar.fetch(f"teams.php?year={RIDERS_YEAR}&filter=Filter"))
        print(f"teams page lists {len(index)} teams")
        # In a patient run a team whose page will not load goes to the back of
        # the queue, so one stubborn page cannot hold up the rest.
        patient = bool(ar.PATIENT_MINUTES)
        deadline = ar.STARTED + ar.PATIENT_MINUTES * 60
        queue = list(index)
        while queue:
            href, listed_name, listed_level = queue.pop(0)
            try:
                team = read_team(ar.fetch(href, tries=1 if patient else 3))
            except ar.NotFound as e:
                print(f"  ! {listed_name or href}: {e}")
                missing.append(listed_name or href)
                continue
            except ar.FetchFailed as e:
                if patient and time.time() + ar.WAIT_AFTER_FAILURE < deadline:
                    clock = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M:%S")
                    print(f"    {clock} no luck with {href}; {len(queue) + 1} teams still to read, next try in {ar.WAIT_AFTER_FAILURE // 60} min")
                    queue.append((href, listed_name, listed_level))
                    time.sleep(ar.WAIT_AFTER_FAILURE)
                    continue
                print(f"  ! {listed_name or href}: {e}")
                missing.append(listed_name or href)
                if patient:
                    missing.extend(name or link for link, name, _ in queue)
                    print("STOPPED: no time left to wait")
                    break
                continue
            level = team["level"] or listed_level
            if level not in ("WorldTeam", "ProTeam"):
                print(f"  - {team['name'] or href}: not a WorldTeam or ProTeam, left out")
                continue
            if not team["riders"]:
                print(f"  ! {team['name'] or href}: no riders found on the page")
                missing.append(team["name"] or listed_name or href)
                continue
            teams.append({"name": team["name"] or listed_name, "level": level, "riders": team["riders"]})
            print(f"  + {teams[-1]['name']} ({level}): {len(team['riders'])} riders")
    except ar.OutOfBudget as e:
        print(f"STOPPED: {e}")
        missing.append("stopped early: " + str(e))
    finally:
        print(f"requests used: {ar.requests_made}; credits {ar.credits}; failed attempts {ar.failures}")
        ar.allowance()

    order = {name: i for i, (_, name, _) in enumerate(index)} if teams else {}
    teams.sort(key=lambda t: (t["level"] != "WorldTeam", order.get(t["name"], 999), t["name"]))
    riders = sum(len(t["riders"]) for t in teams)
    print(f"{len(teams)} teams, {riders} riders; not read: {missing or 'none'}")
    if not teams:
        sys.exit(1)
    data = {
        "year": RIDERS_YEAR,
        "updated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
        "source": "ProCyclingStats team pages",
        "missing": missing,
        "teams": teams,
    }
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"Wrote {OUT_FILE}")
    if missing:
        sys.exit(1)


if __name__ == "__main__":
    sys.stdout.reconfigure(line_buffering=True)
    if os.environ.get("GITHUB_ACTIONS") and not ar.SCRAPER_API_KEY:
        print("No SCRAPER_API_KEY secret is set for this repository, so nothing was fetched.")
        sys.exit(1)
    main()
