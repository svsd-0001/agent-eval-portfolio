"""Reproduce the fixed-capacity counterexample for openai/openai-cookbook#3954.

Run with Python 3.12. All decisions are synthetic. Labels are visible only to fit
(on the calibration set) and evaluate (after selection on the holdout).
"""

import argparse
import json
from fractions import Fraction
from random import Random
from typing import NamedTuple


class Ticket(NamedTuple):
    row: str
    queue: str
    cost: int


class Decision(NamedTuple):
    auto_wrong: int
    reviewed_wrong: int


# Queue, size, cost of any error, initial errors, corrected, introduced.
CALIBRATION = [
    ("A", 100, 1, 40, 18, 8),
    ("B", 100, 1, 20, 17, 1),
    ("C", 800, 2, 40, 14, 4),
]
HOLDOUT = [("A", 100, 1, 40, 16, 8), ("B", 100, 1, 20, 15, 1), ("C", 800, 2, 40, 16, 4)]
POLICIES = ("random", "error", "cost", "error_cost", "gain")


def fixture(spec, prefix, seed):
    rng = Random(seed)
    records = {}
    for queue, size, cost, wrong, fixed, introduced in spec:
        assert 0 <= fixed <= wrong <= size and 0 <= introduced <= size - wrong
        pairs = (
            [Decision(1, 0)] * fixed
            + [Decision(1, 1)] * (wrong - fixed)
            + [Decision(0, 1)] * introduced
            + [Decision(0, 0)] * (size - wrong - introduced)
        )
        rng.shuffle(pairs)
        for i, decision in enumerate(pairs):
            ticket = Ticket(f"{prefix}-{queue}-{i:03d}", queue, cost)
            assert ticket not in records
            records[ticket] = decision
    return records


def fit(records):
    rates = {}
    for key in sorted({(x.queue, x.cost) for x in records}):
        rows = [y for x, y in records.items() if (x.queue, x.cost) == key]
        p_wrong = Fraction(sum(y.auto_wrong for y in rows), len(rows))
        gain = (
            Fraction(sum(y.auto_wrong - y.reviewed_wrong for y in rows), len(rows))
            * key[1]
        )
        rates[key] = {
            "random": 0,
            "error": p_wrong,
            "cost": key[1],
            "error_cost": p_wrong * key[1],
            "gain": gain,
        }
    return rates


def select(tickets, rates, policy, budget):
    if not 0 <= budget <= len(tickets):
        raise ValueError("budget outside available ticket count")
    # Random tie order is reproducible and independent of labels and input order.
    order = sorted(tickets)
    Random(4301).shuffle(order)

    def score(x):
        return rates[x.queue, x.cost][policy]

    order.sort(key=score, reverse=True)
    if policy == "gain":  # Optional reviews only. Capacity is a ceiling.
        order = [x for x in order if score(x) > 0]
    return frozenset(order[:budget])


def evaluate(records, selected):
    assert selected <= records.keys()
    wrong = sum(y.auto_wrong for y in records.values())
    caught = sum(records[x].auto_wrong for x in selected)
    fixed = sum(records[x] == Decision(1, 0) for x in selected)
    introduced = sum(records[x] == Decision(0, 1) for x in selected)
    final = {
        x: y.reviewed_wrong if x in selected else y.auto_wrong
        for x, y in records.items()
    }
    cost = sum(x.cost * e for x, e in final.items())
    assert sum(final.values()) == wrong - fixed + introduced
    assert cost == (
        sum(x.cost * y.auto_wrong for x, y in records.items())
        - sum(
            x.cost * (records[x].auto_wrong - records[x].reviewed_wrong)
            for x in selected
        )
    )
    return {
        "reviews": len(selected),
        "queues": {q: sum(x.queue == q for x in selected) for q in "ABC"},
        "caught": caught,
        "fixed": fixed,
        "introduced": introduced,
        "untouched_errors": wrong - caught,
        "remaining_errors": sum(final.values()),
        "loss": cost,
    }


def perfect(records):
    return {x: Decision(y.auto_wrong, 0) for x, y in records.items()}


def run():
    cal = fixture(CALIBRATION, "train", 19)
    test = fixture(HOLDOUT, "test", 71)
    assert len(cal) == len(test) == 1000 and not (cal.keys() & test.keys())
    rates = fit(cal)
    oracle = fit(perfect(cal))
    keys = list(test)
    assert all(v["gain"] == v["error_cost"] for v in oracle.values())
    base = evaluate(test, set())
    assert (base["remaining_errors"], base["loss"]) == (100, 140)
    table = {}
    for k in (0, 1, 50, 100, 200, 1000):
        scores = {}
        for method in POLICIES:
            chosen = select(keys, rates, method, k)
            assert len(chosen) == k and chosen == select(keys[::-1], rates, method, k)
            scores[method] = evaluate(test, chosen)
        if k in (50, 100, 200):
            table[k] = scores
        ranked = select(keys, oracle, "gain", k)
        assert ranked == select(keys, rates, "error_cost", k)
        assert evaluate(perfect(test), ranked)["introduced"] == 0
    a, b = table[100]["error_cost"], table[100]["gain"]
    assert a["queues"] == {"A": 100, "B": 0, "C": 0} and b["queues"] == {
        "A": 0,
        "B": 100,
        "C": 0,
    }
    assert [
        a[x] for x in ("caught", "fixed", "introduced", "remaining_errors", "loss")
    ] == [40, 16, 8, 92, 132]
    assert [
        b[x] for x in ("caught", "fixed", "introduced", "remaining_errors", "loss")
    ] == [20, 15, 1, 86, 126]
    assert table[200]["gain"] == table[200]["error_cost"]
    # Independent check of all 100-slot allocations. Expected gains in hundredths.
    candidates = [
        (10 * na + 16 * nb + Fraction(5, 2) * (100 - na - nb), na, nb)
        for na in range(101)
        for nb in range(101 - na)
    ]
    assert len(candidates) == 5151 and max(candidates) == (1600, 0, 100)
    for k in (-1, 1001):
        try:
            select(keys, rates, "gain", k)
        except ValueError:
            continue
        raise AssertionError("Invalid budget accepted")
    harmful = fit(
        fixture(
            [("A", 100, 1, 10, 0, 1), ("B", 100, 1, 5, 0, 0), ("C", 800, 2, 12, 0, 2)],
            "control",
            84,
        )
    )
    assert not select(keys, harmful, "gain", 100)
    return {
        "baseline": base,
        "holdout": table,
        "calibration": {
            q: {m: str(s) for m, s in row.items()} for (q, _), row in rates.items()
        },
        "allocations_checked": len(candidates),
    }


def browser_fixture():
    """Publish a fixed order for equal scores, identical to select()."""
    holdout = fixture(HOLDOUT, "test", 71)
    tickets = sorted(holdout)
    Random(4301).shuffle(tickets)
    calibration = {}
    for queue, size, cost, wrong, fixed, introduced in CALIBRATION:
        calibration[queue] = {
            "size": size,
            "cost": cost,
            "wrong": wrong,
            "fixed": fixed,
            "introduced": introduced,
        }
    return {
        "calibration": calibration,
        "queue": "".join(row.queue for row in tickets),
        "auto": "".join(str(holdout[row].auto_wrong) for row in tickets),
        "reviewed": "".join(str(holdout[row].reviewed_wrong) for row in tickets),
    }


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so assertions are enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", action="store_true", help="Export browser inputs")
    args = parser.parse_args()
    result = run()
    print(json.dumps(browser_fixture() if args.fixture else result, indent=2))
