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
    # The address has a second surname the page does not show: it is kept,
    # and scoring matches "Juan Ayuso Pesquera" to a drafted "Juan Ayuso".
    "Tadej Pogačar", "Mathieu van der Poel", "Søren Wærenskjold", "Juan Ayuso Pesquera",
    "Tobias Halland Johannessen", "Jhonatan Narváez", "Ben O'Connor", "Magnus Cort Nielsen",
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
    # Surnames in capitals, as on team pages.
    assert ar.rider_name("rider/brandon-mcnulty", "MCNULTY Brandon") == "Brandon McNulty"
    assert ar.rider_name("rider/wout-van-aert", "VAN AERT Wout") == "Wout van Aert"
    assert ar.rider_name("rider/isaac-del-toro", "DEL TORO Isaac") == "Isaac Del Toro"
    assert ar.rider_name("rider/felix-grossschartner", "GROßSCHARTNER Felix") == "Felix Großschartner"
    # A part of the name in the address but not shown is kept (Ivo Oliveira
    # was once read as "Ivo Emanuel Alves"); scoring matches longer and shorter forms.
    assert ar.rider_name("rider/abel-balderstone-roumens", "BALDERSTONE Abel") == "Abel Balderstone Roumens"
    assert ar.rider_name("rider/ivo-emanuel-alves-oliveira", "ALVES Ivo Emanuel") == "Ivo Emanuel Alves Oliveira"
    assert ar.rider_name("rider/ivo-emanuel-alves-oliveira", "OLIVEIRA Ivo Emanuel Alves") == "Ivo Emanuel Alves Oliveira"
    assert ar.same_rider("Ivo Emanuel Alves Oliveira", "Ivo Oliveira")
    assert ar.same_rider("Abel Balderstone Roumens", "Abel Balderstone")
    assert ar.same_rider("Jefferson Alveiro Cepeda", "Jefferson Cepeda Hernandez") is False
    assert ar.same_rider("Jefferson Alveiro Cepeda Hernandez", "Jefferson Cepeda")
    assert not ar.same_rider("Rui Oliveira", "Ivo Oliveira")
    assert not ar.same_rider("Oliveira", "Ivo Oliveira")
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


def test_rider_list_pages():
    """The teams page and a team page, shaped like the real ones."""
    import rider_list as rl
    index = (
        '<html><body><ul class="topnav"><li><ul><li><a href="team/old-team-2026">Old Team</a></li></ul></li></ul>'
        '<h3>UCI WorldTeams</h3><div class="mt20"><ul class="list lh18 fs14 columns2 mob_columns1">'
        '<li><div><a href="team/alpha-2027">Alpha</a></div></li><li><div><a href="team/beta-2027">Beta</a></div></li></ul></div>'
        '<h3>UCI ProTeams</h3><div class="mt20"><ul class="list lh18  fs14 columns2 mob_columns1">'
        '<li><div><a href="team/gamma-2027">Gamma</a></div></li></ul></div>'
        '<div class="mt20"><ul class="list horizontal"><li><div><a href="team/delta-2027"></a></div></li>'
        '<li><div><a href="team/alpha-2027"></a></div></li></ul></div></body></html>')
    assert rl.team_links(index, 2027) == [
        ("team/alpha-2027", "Alpha", "WorldTeam"), ("team/beta-2027", "Beta", "WorldTeam"),
        ("team/gamma-2027", "Gamma", "ProTeam"), ("team/delta-2027", "", None)]
    row = lambda slug, text: f'<tr><td><a href="rider/{slug}">{text}</a></td></tr>'
    li = lambda slug, text: f'<li><div class="w73"><div class="mr5"><a href="rider/{slug}">{text}</a></div></div></li>'
    team = (
        '<html><head><title>Alpha Team - XRG 2027</title></head><body><h1>Alpha Team - XRG(WT)</h1>'
        '<div class="stab name riderlistcont"><ul class="teamlist list lineh18">'
        + li("joao-almeida", "ALMEIDA João") + li("brandon-mcnulty", "MCNULTY Brandon") + li("tadej-pogacar", "POGAČAR Tadej") +
        '</ul></div><div class="stab age hide riderlistcont"><table class="teamlist"><tbody>'
        + row("tadej-pogacar", "POGAČAR Tadej") + row("joao-almeida", "ALMEIDA João") + row("brandon-mcnulty", "MCNULTY Brandon") +
        '</tbody></table></div>'
        '<ul class="ftr-list"><li class="group"><ul><li><a href="rider/remco-evenepoel">Remco Evenepoel</a></li></ul></li></ul>'
        '</body></html>')
    assert rl.read_team(team) == {"name": "Alpha Team - XRG", "level": "WorldTeam",
                                  "riders": ["João Almeida", "Brandon McNulty", "Tadej Pogačar"]}


def test_paths_and_labels():
    race = {"slug": "paris-nice"}
    assert ar.page_path(race, 2027, "result") == "race/paris-nice/2027/result"
    assert ar.page_path(race, 2027, "prologue") == "race/paris-nice/2027/prologue"
    assert ar.page_path(race, 2027, 4) == "race/paris-nice/2027/stage-4"
    assert [ar.stage_label(s) for s in ("result", "prologue", 7)] == ["One day race", "Prologue", "Stage 7"]


def dated(title, riders, day):
    """A results page for a given day ("2027-03-05")."""
    import datetime
    d = datetime.date.fromisoformat(day)
    return page(title, riders).replace("09 June 2026", f"{d.day:02d} {d.strftime('%B')} {d.year}")


EMPTY = "<html><head><title>Not raced yet</title></head><body></body></html>"


def run_days(ar, tmp, races, pages, runs, broken=()):
    """Runs the daily job at each (day, hour) and returns (results, calls made).
    pages: path -> (day, hour from which the result is up, html). Before that
    moment the page exists but is empty, as on ProCyclingStats."""
    import datetime, json
    json.dump({"races": races}, open(f"{tmp}/races.json", "w"))
    calls = []
    now = {}

    def fake_fetch(path):
        calls.append((now["day"], now["hour"], path))
        if path in broken:
            raise ar.FetchFailed(f"could not fetch {path}: HTTP 500")
        if path not in pages:
            raise ar.NotFound(path)
        day, hour, html = pages[path]
        return html if (now["day"], now["hour"]) >= (day, hour) else EMPTY

    ar.fetch = fake_fetch
    ar.RACES_FILE, ar.RESULTS_FILE, ar.YEAR = f"{tmp}/races.json", f"{tmp}/results.json", 2027
    for day, hour in runs:
        now.update(day=day, hour=hour)
        ar.TODAY, ar.HOUR = datetime.date.fromisoformat(day), hour
        ar.daily()
    return ar.load_json(f"{tmp}/results.json", {}), calls


def fresh(tmp="/tmp/vd-scraper-test"):
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    ar.UCI_PAGES = 0   # only the UCI test fetches the ranking
    return tmp


RUNS = [(f"2027-03-{d:02d}", h) for d in range(4, 11) for h in (5, 18)]   # the two scheduled runs, 4 to 10 March


def test_daily_runs_spend_one_request_per_result():
    """A week of scheduled runs: a stage race with a prologue and a team time
    trial, one without a prologue, and one-day races that finish early, on
    time and late. Every result is filed and almost nothing is asked twice."""
    tmp = fresh()
    races = [
        {"race": "Week Race", "slug": "week", "start": "2027-03-04", "end": "2027-03-09", "kind": "stage"},
        {"race": "Plain Race", "slug": "plain", "start": "2027-03-05", "end": "2027-03-06", "kind": "stage"},
        {"race": "One Day Classic", "slug": "classic", "start": "2027-03-06", "end": "2027-03-06", "kind": "oneday"},
        {"race": "Early Race", "slug": "early", "start": "2027-03-06", "end": "2027-03-06", "kind": "oneday", "finish": "early"},
        {"race": "Late Race", "slug": "late", "start": "2027-03-06", "end": "2027-03-06", "kind": "oneday", "finish": "late"},
        {"race": "Later Race", "slug": "later", "start": "2027-05-01", "end": "2027-05-01", "kind": "oneday"},
    ]
    up = lambda day, hour, title, riders=RIDERS: (day, hour, dated(title, riders, day))
    pages = {
        "race/week/2027/prologue": up("2027-03-04", 16, "Week Race 2027 Prologue results"),
        "race/week/2027/stage-1": up("2027-03-05", 16, "Week Race 2027 Stage 1 results", list(reversed(RIDERS))),
        "race/week/2027/stage-2": up("2027-03-06", 16, "Week Race 2027 Stage 2 (TTT) results"),
        "race/week/2027/stage-3": up("2027-03-07", 16, "Week Race 2027 Stage 3 results"),
        "race/week/2027/stage-4": up("2027-03-08", 16, "Week Race 2027 Stage 4 results"),
        "race/week/2027/stage-5": up("2027-03-09", 16, "Week Race 2027 Stage 5 results"),
        "race/plain/2027/stage-1": up("2027-03-05", 16, "Plain Race 2027 Stage 1 results"),
        "race/plain/2027/stage-2": up("2027-03-06", 16, "Plain Race 2027 Stage 2 results"),
        "race/classic/2027/result": up("2027-03-06", 16, "One Day Classic 2027 One day race results"),
        "race/early/2027/result": up("2027-03-06", 4, "Early Race 2027 One day race results"),
        "race/late/2027/result": up("2027-03-06", 21, "Late Race 2027 One day race results"),
    }
    data, calls = run_days(ar, tmp, races, pages, RUNS)
    got = {(r["race"], r["stage"]): r["date"] for r in data["rows"]}
    assert got == {
        ("Week Race", "Prologue"): "2027-03-04", ("Week Race", "Stage 1"): "2027-03-05",
        ("Week Race", "Stage 3"): "2027-03-07", ("Week Race", "Stage 4"): "2027-03-08",
        ("Week Race", "Stage 5"): "2027-03-09",
        ("Plain Race", "Stage 1"): "2027-03-05", ("Plain Race", "Stage 2"): "2027-03-06",
        ("One Day Classic", "One day race"): "2027-03-06", ("Early Race", "One day race"): "2027-03-06",
        ("Late Race", "One day race"): "2027-03-06",
    }, got
    assert all(len(r["top10"]) == 10 for r in data["rows"])
    assert {"race": "Week Race", "stage": "Stage 2", "why": "team time trial", "date": "2027-03-06"} in data["skipped"]
    assert sorted(data["complete"]) == ["Early Race", "Late Race", "One Day Classic", "Plain Race", "Week Race"]
    # 11 pages hold a result or a team time trial. The only extra request is
    # the look at stage 1 on the day of the prologue.
    assert len(calls) == 12, calls
    assert ("2027-03-04", 18, "race/week/2027/stage-1") in calls
    assert not [c for c in calls if "later" in c[2]]                       # not on yet
    assert ("2027-03-06", 5, "race/early/2027/result") in calls            # Australia: asked in the morning
    assert ("2027-03-07", 5, "race/late/2027/result") in calls             # Canada: asked the morning after
    assert not [c for c in calls if c[1] == 5 and "week" in c[2]]          # no morning look at an afternoon stage


def test_late_results_and_failed_pages_are_picked_up_next_run():
    tmp = fresh()
    races = [{"race": "One Day Classic", "slug": "classic", "start": "2027-03-06", "end": "2027-03-06", "kind": "oneday"},
             {"race": "Plain Race", "slug": "plain", "start": "2027-03-05", "end": "2027-03-06", "kind": "stage"}]
    pages = {
        "race/classic/2027/result": ("2027-03-06", 20, dated("One Day Classic 2027 results", RIDERS, "2027-03-06")),  # posted late
        "race/plain/2027/stage-1": ("2027-03-05", 16, dated("Plain Race 2027 Stage 1 results", RIDERS, "2027-03-05")),
        "race/plain/2027/stage-2": ("2027-03-06", 16, dated("Plain Race 2027 Stage 2 results", RIDERS, "2027-03-06")),
    }
    # Evening of 6 March: the classic is not posted yet and stage 2 cannot be fetched.
    data, calls = run_days(ar, tmp, races, pages, [("2027-03-05", 18), ("2027-03-06", 18)], broken={"race/plain/2027/stage-2"})
    assert [(r["race"], r["stage"]) for r in data["rows"]] == [("Plain Race", "Stage 1")], data["rows"]
    assert data["complete"] == []
    # Next morning both are there.
    data, calls = run_days(ar, tmp, races, pages, [("2027-03-07", 5)])
    assert len(data["rows"]) == 3 and sorted(data["complete"]) == ["One Day Classic", "Plain Race"], data
    assert len(calls) == 2, calls
    # And after that nothing more is asked.
    data, calls = run_days(ar, tmp, races, pages, [("2027-03-07", 18), ("2027-03-08", 5)])
    assert calls == [], calls


def gt_table(headers, ranked, extra_rows=""):
    head = "".join(f"<th>{h}</th>" for h in headers)
    return (f'<div class="resultCont"><table class="results"><thead><tr>{head}</tr></thead><tbody>'
            f"{rows(ranked)}{extra_rows}</tbody></table></div>")


def test_grand_tour_stage_page():
    stage_h = ["Rnk", "BIB", "Rider", "Team", "UCI", "PCS"]
    class_h = ["Rnk", "BIB", "Prev.", "▼▲", "Rider", "Team"]
    out_rows = ('<tr><td>DNF</td><td><a href="rider/paul-double">DOUBLE Paul</a></td></tr>'
                '<tr><td>DNS</td><td><a href="rider/stefan-kung">KÜNG Stefan</a></td></tr>'
                '<tr><td>DF</td><td><a href="rider/finished-anyway">ANYWAY Finished</a></td></tr>')
    html = ("<html><head><title>La Vuelta 2026 Stage 19 results</title></head><body><div>Date: 11 September 2026</div>"
            + gt_table(stage_h, RIDERS, out_rows)
            + gt_table(class_h + ["UCI"], list(reversed(RIDERS)))          # GC
            + gt_table(class_h + ["Pnt"], RIDERS[2:])                      # points
            + gt_table(class_h + ["Today"], RIDERS[4:])                    # youth
            + gt_table(class_h + ["Pnt"], RIDERS[6:])                      # mountains
            + gt_table(["#", "Prev", "▼▲", "Team", "Class", "Time"], [])   # teams
            + "</body></html>")
    gt = ar.parse_page(html)["gt"]
    assert gt["results"] == EXPECTED[:11], gt["results"]            # only ranked riders, up to 12
    assert gt["gc"] == list(reversed(EXPECTED))[:10], gt["gc"]
    assert gt["points"] == EXPECTED[2:5], gt["points"]
    assert gt["youth"] == EXPECTED[4:7], gt["youth"]
    assert gt["mountains"] == EXPECTED[6:9], gt["mountains"]
    assert gt["out"] == [{"name": "Paul Double", "status": "DNF"}, {"name": "Stefan Küng", "status": "DNS"}], gt["out"]


def test_start_list_page():
    html = ('<html><body><ul class="startlist_v4">'
            '<li><div class="ridersCont"><div><a href="team/uae-2026">UAE Team Emirates - XRG (WT)</a></div>'
            '<ul><li><a href="rider/tadej-pogacar">POGAČAR Tadej</a></li><li><a href="rider/joao-almeida">ALMEIDA João</a></li></ul></div></li>'
            '<li><div class="ridersCont"><div><a href="team/burgos-2026">Burgos Burpellet BH (PRT)</a></div>'
            '<ul><li><a href="rider/sergio-chumil">CHUMIL Sergio Geovani</a></li></ul></div></li>'
            '</ul><ul class="ftr-list"><li><a href="rider/wout-van-aert">Wout van Aert</a></li></ul></body></html>')
    riders = ar.parse_startlist(html)
    assert riders == [
        {"name": "Tadej Pogačar", "team": "UAE Team Emirates - XRG"},
        {"name": "João Almeida", "team": "UAE Team Emirates - XRG"},
        {"name": "Sergio Chumil", "team": "Burgos Burpellet BH"},
    ], riders


def test_grand_tour_feed_start_list_and_neutralised_stage():
    """A short Grand Tour: the start list is fetched once a day in the evening
    before stage 1; each stage goes into the Grand Tour feed with who left the
    race; a stage that never gets a result (neutralised) is skipped two days
    on instead of holding up the rest."""
    import json
    tmp = fresh()
    ar.GT_FEED = tmp + "/gt-{year}-{game}.json"
    races = [{"race": "La Vuelta Ciclista a España", "slug": "vuelta-a-espana", "start": "2027-03-05", "end": "2027-03-07", "kind": "stage"}]
    out_row = '<tr><td>DNF</td><td><a href="rider/paul-double">DOUBLE Paul</a></td></tr>'
    stage_h = ["Rnk", "Rider", "Team"]
    class_h = ["Rnk", "Prev.", "▼▲", "Rider", "Team"]

    def gt_page(day, extra=""):
        import datetime
        d = datetime.date.fromisoformat(day)
        return ("<html><head><title>Vuelta 2027 results</title></head><body>"
                f"<div>Date: {d.day:02d} {d.strftime('%B')} {d.year}</div>"
                + gt_table(stage_h, RIDERS, extra) + gt_table(class_h + ["UCI"], RIDERS)
                + gt_table(class_h + ["Pnt"], RIDERS) + gt_table(class_h + ["Today"], RIDERS)
                + gt_table(class_h + ["Pnt"], RIDERS) + "</body></html>")
    start_list = ('<html><body><ul class="startlist_v4">'
                  + "".join(f'<li><div class="ridersCont"><div><a href="team/t{i}">Team {i} (WT)</a></div><ul>'
                            + "".join(f'<li><a href="rider/{f}-{l}">{l.upper()} {f.title()}</a></li>' for f, l in
                                      ((f, l) for f in ("anna", "bert", "carl", "dirk", "emil", "finn", "gert", "hans") for l in (("ames", "berg", "cruz", "dahl")[i],)))
                            + "</ul></div></li>" for i in range(4))
                  + "</ul></body></html>")
    pages = {
        "race/vuelta-a-espana/2027/startlist": ("2027-03-01", 0, start_list),
        "race/vuelta-a-espana/2027/stage-1": ("2027-03-05", 16, gt_page("2027-03-05")),
        "race/vuelta-a-espana/2027/stage-2": ("2099-01-01", 0, EMPTY),          # neutralised: never a result
        "race/vuelta-a-espana/2027/stage-3": ("2027-03-07", 16, gt_page("2027-03-07", out_row)),
    }
    runs = [("2027-03-03", 18), ("2027-03-04", 5), ("2027-03-04", 18), ("2027-03-05", 18),
            ("2027-03-06", 18), ("2027-03-07", 18), ("2027-03-08", 18)]
    data, calls = run_days(ar, tmp, races, pages, runs)
    feed = json.load(open(tmp + "/gt-2027-vuelta.json"))
    assert len(feed["startlist"]) == 32 and feed["startlist"][0]["team"] == "Team 0", feed["startlist"][:2]
    starts = [c for c in calls if c[2].endswith("/startlist")]
    assert [c[0] for c in starts] == ["2027-03-03", "2027-03-04", "2027-03-05"], starts   # evenings only, once a day
    # Stage 2 never had a result table, so it isn't in the feed; stage 3 is.
    assert [s["stage"] for s in feed["stages"]] == [1, 3], feed["stages"]
    assert feed["stages"][1]["out"] == [{"name": "Paul Double", "status": "DNF"}]
    assert feed["stages"][1]["gc"][:2] == EXPECTED[:2]
    assert [r["stage"] for r in data["rows"]] == ["Stage 1", "Stage 3"], data["rows"]
    ar.GT_FEED = "data/gt-{year}-{game}.json"


def letters(n):
    """A made-up surname for rank n: 1 -> "aab"."""
    return "".join("abcdefghij"[int(d)] for d in f"{n:03d}") + "b"


def uci_page(first, count, points_from):
    """A UCI season ranking page: `count` riders from rank `first`."""
    rows = "".join(
        f'<tr><td>{first + i}</td><td>{first + i}</td><td>-</td>'
        f'<td><a href="rider/rider-{letters(first + i)}">{letters(first + i).upper()} Rider</a></td>'
        f'<td><a href="team/team-{i % 3}">Team {i % 3}</a></td><td>{points_from - i}.5</td></tr>'
        for i in range(count))
    return ('<html><head><title>UCI World Ranking</title></head><body><table class="basic">'
            '<thead><tr><th>Rnk</th><th>Prev.</th><th>+/-</th><th>Ridername</th><th>Team</th><th>Points</th></tr></thead>'
            f'<tbody>{rows}</tbody></table></body></html>')


def test_uci_ranking_weekly():
    import json
    tmp = fresh()
    ar.UCI_PAGES, ar.UCI_FILE = 5, tmp + "/uci-{year}.json"
    got = ar.parse_uci_ranking(uci_page(101, 3, 500))
    assert got[0] == (101, "Rider Babb", "Team 0", 500.5), got[0]
    races = [{"race": "Tour Down Under", "slug": "tour-down-under", "kind": "stage", "start": "2027-01-20",
              "end": "2027-01-25", "stages": 6}]
    week = {"n": 0}

    def pages():
        # Page 1 full, page 2 has 40 riders: the fetch stops there.
        b = week["n"] * 10
        return {ar.uci_page_path(1): ("2027-01-01", 0, uci_page(1, 100, 1000 + b)),
                ar.uci_page_path(2): ("2027-01-01", 0, uci_page(101, 40, 400 + b))}
    runs = [("2027-01-20", 18), ("2027-01-21", 5), ("2027-01-21", 18), ("2027-01-22", 18)]
    data, calls = run_days(ar, tmp, races, pages(), runs)
    uci_calls = [c for c in calls if c[2].startswith("rankings")]
    # Not on the first race's day, not in the morning; once on the 21st evening.
    assert [(c[0], c[1]) for c in uci_calls] == [("2027-01-21", 18)] * 2, uci_calls
    week["n"] = 1
    run_days(ar, tmp, races, pages(), [("2027-01-27", 18), ("2027-01-28", 18), ("2027-01-28", 19)])
    data = json.load(open(tmp + "/uci-2027.json"))
    assert data["dates"] == ["2027-01-21", "2027-01-28"], data["dates"]
    assert len(data["riders"]) == 140
    top = data["riders"][0]
    assert top["name"] == "Rider Aabb" and top["points"] == 1010.5 and top["w"] == [1000.5, 1010.5], top
    # A half-fetched week (page 2 failing) saves nothing.
    week["n"] = 2
    run_days(ar, tmp, races, pages(), [("2027-02-04", 18)], broken=(ar.uci_page_path(2),))
    assert json.load(open(tmp + "/uci-2027.json"))["dates"] == ["2027-01-21", "2027-01-28"]
    ar.UCI_FILE = "data/uci-{year}.json"


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
