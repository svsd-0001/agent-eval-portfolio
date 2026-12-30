"""Render the two 100-review outcomes from the saved Python results."""

import json
from pathlib import Path

HERE = Path(__file__).parent
INK, CREAM, RED = "#171717", "#F5F0DC", "#F0442E"


def squares(start, stop):
    return "".join(
        f"M{229 + i % 10 * 15} {24 + i // 10 * 15}h12v12h-12Z"
        for i in range(start, stop)
    )


def panel(x, name, result, bg, fg):
    assert result["queues"][name] == result["reviews"] == 100
    remaining = result["remaining_errors"]
    fixed = result["fixed"]
    added = result["introduced"]
    assert remaining == 100 - fixed + added
    return f"""<g transform="translate({x} 0)">
<rect width="400" height="196" fill="{bg}"/>
<g fill="{fg}">
<text x="23" y="40" font-weight="bold" font-size="21" letter-spacing="1">QUEUE {name}</text>
<text x="18" y="129" font-family="Arial,Helvetica,sans-serif" font-weight="bold" font-size="100" letter-spacing="-6">{remaining}</text>
<text x="23" y="171" font-size="18">{fixed} fixed · {added} new</text>
<path d="{squares(0, 100 - fixed)}"/>
<path opacity=".15" d="{squares(remaining, 100)}"/>
</g>
<path fill="{RED}" d="{squares(100 - fixed, remaining)}"/>
</g>"""


def render():
    scores = json.loads((HERE / "review-results.json").read_text())["holdout"]["100"]
    a, b = scores["error_cost"], scores["gain"]
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="294" viewBox="0 0 800 196" role="img" aria-labelledby="name detail">
<title id="name">Errors remaining after 100 reviews</title>
<desc id="detail">Each square represents one error. Red marks errors introduced during review. Queue A leaves {a["remaining_errors"]} errors. Queue B leaves {b["remaining_errors"]}.</desc>
<g font-family="ui-monospace,DejaVu Sans Mono,monospace">
{panel(0, "A", a, INK, CREAM)}
{panel(400, "B", b, CREAM, INK)}
</g>
</svg>
"""


if __name__ == "__main__":
    print(render(), end="")
