"""Checks for the scraper's name handling and page reading. Run with:
    python scraper/test_annual_results.py
The pages here are small stand-ins shaped like ProCyclingStats pages."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import annual_results as ar


def rows(riders):
    return "".join(
        f'<tr><td>{i + 1}</td><td><a href="team/x">Team</a></td><td><a href="rider/{slug}">{text}</a></td></tr>'
        for i, (slug, text) in enumerate(riders))


RIDERS = [
    ("tadej-pogacar", "Pogačar Tadej"), ("mathieu-van-der-poel", "van der Poel Mathieu"),
    ("soren-waerenskjold", "WÆRENSKJOLD Søren"), ("juan-ayuso-pesquera", "Ayuso Juan"),
    ("tobias-halland-johannessen", "JOHANNESSEN Tobias Halland"), ("jhonatan-narvaez", "Narváez Jhonatan"),
    ("ben-o-connor", "O'Connor Ben"), ("magnus-cort-nielsen", "Cort Magnus"),
    ("tim-torn-teutenberg", "Teutenberg Tim Torn"), ("lukas-kubis", "KUBIŠ Lukáš"),
    ("someone-else", "Completely Different"),
]
EXPECTED = [
    "Tadej Pogačar", "Mathieu van der Poel", "Søren Wærenskjold", "Juan Ayuso",
    "Tobias Halland Johannessen", "Jhonatan Narváez", "Ben O'Connor", "Magnus Cort",
    "Tim Torn Teutenberg", "Lukáš Kubiš", "Someone Else",
]


def page(title, riders, extra=""):
    return (f"<html><head><title>{title}</title></head><body><h1>{title}</h1>"
            f"<div>Date: 09 June 2026</div>{extra}"
            f'<table class="results"><tbody>{rows(riders[:3])}</tbody></table>'   # a small "today" widget
            f'<table class="results"><tbody>{rows(riders)}</tbody></table>'
            f'<table class="results"><tbody>{rows(list(reversed(riders)))}</tbody></table>'  # GC table
            "</body></html>")


def test_names():
    got = [ar.rider_name("rider/" + slug, text) for slug, text in RIDERS]
    assert got == EXPECTED, got
    # Names match the same way the site matches them, whatever the spelling.
    assert ar.key("Søren Wærenskjold") == ar.key("Soren Waerenskjold") == "soren waerenskjold"
    assert ar.key("Tadej Pogačar") == "tadej pogacar"
    assert ar.key("Jean-Luc  Élan") == "jean luc elan"
    assert ar.rider_name("team/uae", "UAE") == ""
    # A namesake's digit in the address is not part of the name.
    assert ar.rider_name("rider/matthew-fox2", "Fox Matthew") == "Matthew Fox"
    assert ar.rider_name("rider/matthew-fox2", "") == "Matthew Fox"


def test_stage_page():
    parsed = ar.parse_page(page("Tour Auvergne - Rhône-Alpes 2026 Stage 4 results", RIDERS))
    assert parsed["names"] == EXPECTED, parsed["names"]   # the first table with ten or more riders
    assert parsed["date"] == "2026-06-09"
    assert parsed["is_ttt"] is False


def test_team_time_trial_and_empty_pages():
    assert ar.parse_page(page("Tour Auvergne - Rhône-Alpes 2026 Stage 3 (TTT) results", RIDERS))["is_ttt"] is True
    upcoming = ar.parse_page("<html><head><title>Paris-Nice 2027 Stage 5</title></head><body><h1>Stage 5</h1></body></html>")
    assert upcoming["names"] == [] and upcoming["is_ttt"] is False


def test_date_skips_lookalikes():
    html = page("Race 2026 Stage 1 results", RIDERS, extra="").replace(
        "<div>Date: 09 June 2026</div>", "<div>28 Tour 2026</div><div>Date: 21st January 2026</div>")
    assert ar.parse_page(html)["date"] == "2026-01-21"


def test_paths_and_labels():
    race = {"slug": "paris-nice"}
    assert ar.page_path(race, 2027, "result") == "race/paris-nice/2027/result"
    assert ar.page_path(race, 2027, "prologue") == "race/paris-nice/2027/prologue"
    assert ar.page_path(race, 2027, 4) == "race/paris-nice/2027/stage-4"
    assert [ar.stage_label(s) for s in ("result", "prologue", 7)] == ["One day race", "Prologue", "Stage 7"]


def test_daily_run_with_canned_pages(tmp="/tmp/vd-scraper-test"):
    """A whole daily run against canned pages: a one-day race, and a stage race
    with a prologue, a team time trial and a stage still to come."""
    import json, shutil
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    races = {"races": [
        {"race": "One Day Classic", "slug": "one-day", "start": "2027-03-06", "end": "2027-03-06", "kind": "oneday"},
        {"race": "Week Race", "slug": "week-race", "start": "2027-03-04", "end": "2027-03-09", "kind": "stage"},
        {"race": "Later Race", "slug": "later", "start": "2027-05-01", "end": "2027-05-01", "kind": "oneday"},
    ]}
    json.dump(races, open(f"{tmp}/races.json", "w"))
    pages = {
        "race/one-day/2027/result": page("One Day Classic 2027 One day race results", RIDERS),
        "race/week-race/2027/prologue": page("Week Race 2027 Prologue results", RIDERS),
        "race/week-race/2027/stage-1": page("Week Race 2027 Stage 1 results", list(reversed(RIDERS))),
        "race/week-race/2027/stage-2": page("Week Race 2027 Stage 2 (TTT) results", RIDERS),
        "race/week-race/2027/stage-3": "<html><head><title>Week Race 2027 Stage 3</title></head><body></body></html>",
    }
    calls = []

    def fake_fetch(path):
        calls.append(path)
        if path not in pages:
            raise ar.NotFound(path)
        return pages[path]

    ar.fetch = fake_fetch
    ar.RACES_FILE, ar.RESULTS_FILE, ar.YEAR = f"{tmp}/races.json", f"{tmp}/results.json", 2027
    ar.TODAY = __import__("datetime").date(2027, 3, 6)
    ar.daily()
    data = json.load(open(f"{tmp}/results.json"))
    got = [(r["race"], r["stage"], r["top10"][0], len(r["top10"])) for r in data["rows"]]
    assert ("One Day Classic", "One day race", "Tadej Pogačar", 10) in got, got
    assert ("Week Race", "Prologue", "Tadej Pogačar", 10) in got, got
    assert ("Week Race", "Stage 1", "Someone Else", 10) in got, got
    assert len(got) == 3, got
    assert {"race": "Week Race", "stage": "Stage 2", "why": "team time trial"} in data["skipped"]
    assert data["complete"] == ["One Day Classic"]
    assert "race/later/2027/result" not in calls            # not on yet: no request spent
    # A second run the same day asks only for what is still open.
    calls.clear()
    ar.daily()
    assert calls == ["race/week-race/2027/stage-3"], calls
    # A page that cannot be fetched is left for the next run; nothing is lost
    # and the run does not stop.
    pages["race/week-race/2027/stage-3"] = page("Week Race 2027 Stage 3 results", RIDERS)
    broken = {"race/week-race/2027/stage-3"}

    def flaky_fetch(path):
        if path in broken:
            raise ar.FetchFailed(f"could not fetch {path}: HTTP 500")
        return fake_fetch(path)

    ar.fetch = flaky_fetch
    ar.daily()
    assert len(json.load(open(f"{tmp}/results.json"))["rows"]) == 3
    broken.clear()
    ar.daily()
    rows = json.load(open(f"{tmp}/results.json"))["rows"]
    assert ("Week Race", "Stage 3") in [(r["race"], r["stage"]) for r in rows], rows


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
