"""Trial-wipe sheet rules for the two-band fixture.

垫板夹具在原图坐标上有固定的四条签位行：上带前/后签与下带前/后签。
每档夹具只擦一条带、封存另一条带；封存带两签的本行浅色实点数分别与
试擦带同位置签位相比，最多可少 ``WITNESS_TOLERANCE`` 个浅点才够作见证。
"""

from image_lab.validation import Invalid, choice

# 原图 Y 坐标上的固定签位（同夹具通用，换砖照也可直接用）。
SIGNATURES = (
    ("upper_front", 241, "上带前签"),
    ("upper_back", 249, "上带后签"),
    ("lower_front", 257, "下带前签"),
    ("lower_back", 265, "下带后签"),
)
BANDS = {
    "upper": {"label": "上带", "front": "upper_front", "back": "upper_back"},
    "lower": {"label": "下带", "front": "lower_front", "back": "lower_back"},
}
GEARS = (
    {"key": "upper_wipe", "label": "上擦下留", "wipe": "upper", "sealed": "lower"},
    {"key": "lower_wipe", "label": "下擦上留", "wipe": "lower", "sealed": "upper"},
)
GEAR_KEYS = tuple(gear["key"] for gear in GEARS)
WITNESS_TOLERANCE = 70


def gear_value(value):
    return choice(value, "夹具档", GEAR_KEYS)


def evaluate(rows):
    """Evaluate both fixture gears from measured per-row pale pixel counts."""
    counts = {int(row["y"]): int(row["pale_pixels"]) for row in rows}
    signatures = {}
    missing = []
    for key, y, label in SIGNATURES:
        available = y in counts
        if not available:
            missing.append(key)
        signatures[key] = {
            "key": key, "y": y, "label": label, "in_box": available,
            "pale_pixels": counts.get(y),
        }

    bands = {}
    for band, spec in BANDS.items():
        front, back = signatures[spec["front"]], signatures[spec["back"]]
        record = {"label": spec["label"], "front_y": front["y"], "back_y": back["y"],
                  "front": front["pale_pixels"], "back": back["pale_pixels"],
                  "guarantee": None, "guarantee_sig": None, "guarantee_y": None}
        if front["in_box"] and back["in_box"]:
            # 两签中点数较少的作保证，同数取前签。
            if front["pale_pixels"] <= back["pale_pixels"]:
                record.update(guarantee=front["pale_pixels"], guarantee_sig=front["key"],
                              guarantee_y=front["y"])
            else:
                record.update(guarantee=back["pale_pixels"], guarantee_sig=back["key"],
                              guarantee_y=back["y"])
        bands[band] = record

    gears = []
    for spec in GEARS:
        wipe, sealed = bands[spec["wipe"]], bands[spec["sealed"]]
        front_delta = back_delta = None
        qualified = False
        if wipe["guarantee"] is not None and sealed["guarantee"] is not None:
            front_delta = sealed["front"] - wipe["front"]
            back_delta = sealed["back"] - wipe["back"]
            qualified = front_delta >= -WITNESS_TOLERANCE and back_delta >= -WITNESS_TOLERANCE
        gears.append({
            "key": spec["key"], "label": spec["label"], "qualified": qualified,
            "wipe_band": spec["wipe"], "sealed_band": spec["sealed"],
            "wipe_label": wipe["label"], "sealed_label": sealed["label"],
            "wipe_guarantee": wipe["guarantee"], "wipe_guarantee_sig": wipe["guarantee_sig"],
            "wipe_guarantee_y": wipe["guarantee_y"],
            "sealed_guarantee": sealed["guarantee"], "sealed_guarantee_sig": sealed["guarantee_sig"],
            "sealed_guarantee_y": sealed["guarantee_y"],
            "front_delta": front_delta, "back_delta": back_delta,
            "tolerance": WITNESS_TOLERANCE,
        })

    eligible = [gear for gear in gears if gear["qualified"]]
    recommended = rank_gears(eligible)[0]["key"] if eligible else None
    return {"signatures": signatures, "missing": missing, "bands": bands,
            "gears": gears, "eligible": bool(eligible), "recommended": recommended,
            "tolerance": WITNESS_TOLERANCE}


def rank_gears(eligible):
    """优先保证试擦带有足够浅痕，再尽量多留封存浅痕。"""
    return sorted(eligible, key=lambda gear: (
        -gear["wipe_guarantee"], -gear["sealed_guarantee"], GEAR_KEYS.index(gear["key"])))


def build_order(evaluation):
    """Persist a fresh trial-wipe order, or None when neither gear is qualified."""
    eligible = [gear for gear in evaluation["gears"] if gear["qualified"]]
    if not eligible:
        return None
    recommended = rank_gears(eligible)[0]["key"]
    return {
        "adopted": recommended,
        "recommended": recommended,
        "generation": 1,
        "signatures": [
            {"key": key, "y": item["y"], "label": item["label"],
             "pale_pixels": item["pale_pixels"]}
            for key, item in evaluation["signatures"].items()
        ],
        "gears": eligible,
        "receipt": None,
    }


def adopted_gear(order):
    if not order:
        raise Invalid("这张砖样卡还没有试擦单")
    gear = next((item for item in order["gears"] if item["key"] == order["adopted"]), None)
    if gear is None or not gear["qualified"]:
        raise Invalid("采用档已不合格，请重新保存并测量")
    return gear


def validate_receipt_card(order, issuer_id, receipt_id, identifier):
    if not order:
        raise Invalid("这张砖样卡还没有试擦单")
    receipt_id = identifier(receipt_id)
    if receipt_id == issuer_id:
        raise Invalid("发单原卡不能当实收照，请另选接件班实收照")
    return receipt_id
