"""Save immutable brick photographs and source footprint settings."""

import json
from pathlib import Path
from threading import RLock
from uuid import uuid4

from image_lab.validation import Conflict, Invalid, identifier, integer, object_value, text

from . import sample, trial


class Cards:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()

    def folder(self, key):
        folder = self.root / identifier(key)
        if not (folder / "card.json").is_file():
            raise Invalid("没有找到这份砖样卡")
        return folder

    def read(self, key, revision=None):
        with self.lock:
            card = json.loads((self.folder(key) / "card.json").read_text())
            if revision is not None and integer(revision, "工作版本", 1) != card["revision"]:
                raise Conflict("砖样卡已经改动，请重新打开")
            return card

    @staticmethod
    def commit(folder, card):
        stage = folder / (uuid4().hex + ".tmp")
        stage.write_text(json.dumps(card, ensure_ascii=False, allow_nan=False))
        stage.replace(folder / "card.json")

    @staticmethod
    def order_summary(card):
        order = card.get("order")
        if not order:
            return None
        receipt = order.get("receipt")
        gear = next((item for item in order["gears"] if item["key"] == order["adopted"]), None)
        return {
            "adopted": order["adopted"],
            "adopted_label": gear["label"] if gear else None,
            "generation": order["generation"],
            "guarantee_sig": gear["wipe_guarantee_sig"] if gear else None,
            "guarantee_y": gear["wipe_guarantee_y"] if gear else None,
            "guarantee_pale_pixels": gear["wipe_guarantee"] if gear else None,
            "has_order": True,
            "receipt_state": receipt["state"] if receipt else None,
            "receipt_generation": receipt["generation"] if receipt else None,
            "receipt_active": bool(receipt and receipt["state"] == "confirmed"
                                   and receipt["generation"] == order["generation"]),
        }

    def list(self):
        with self.lock:
            rows = []
            for path in self.root.glob("*/card.json"):
                card = json.loads(path.read_text())
                rows.append({**{key: card[key] for key in ("id", "name", "synthetic", "revision")},
                             "order": self.order_summary(card),
                             "modified_ns": path.stat().st_mtime_ns})
            return sorted(rows, key=lambda row: (-row["modified_ns"], row["id"]))

    def create(self, name, title, size, data, config, synthetic=False):
        name = text(name, "砖样卡名称", 80, False)
        title = text(title, "原片名称", 140, False)
        with self.lock:
            if len(self.list()) >= 150:
                raise Invalid("砖样卡库已达150份")
            key = uuid4().hex
            folder = self.root / key
            folder.mkdir()
            (folder / "capture.png").write_bytes(data)
            card = {"id": key, "revision": 1, "name": name, "photo_name": title, "synthetic": synthetic,
                    "width": size[0], "height": size[1], "settings": config, "order": None}
            self.commit(folder, card)
            return card

    def demo(self):
        size, image, config = sample.practice()
        return self.create("练习 · 红砖浅色试样", "合成砖样.png", size, image, config, synthetic=True)

    def update(self, key, value):
        with self.lock:
            card = self.read(key, integer(value.get("revision"), "工作版本", 1))
            incoming = object_value(value.get("settings", {}), "砖样设置")
            config = sample.settings({**card["settings"], **incoming}, (card["width"], card["height"]))
            card.update(name=text(value.get("name", card["name"]), "砖样卡名称", 80, False),
                        settings=config, revision=card["revision"] + 1)
            # 重新测量后旧试擦单与收件记录一律作废，按当前测量框和阈值重开一张单。
            result = sample.report(sample.pixels(self.folder(key) / "capture.png"), config)
            evaluation = trial.evaluate(result["rows"])
            card["order"] = trial.build_order(evaluation)
            self.commit(self.folder(key), card)
            return card, evaluation

    def adopt_gear(self, key, value):
        with self.lock:
            body = object_value(value, "改档请求")
            card = self.read(key, integer(body.get("revision"), "工作版本", 1))
            gear_key = trial.gear_value(body.get("adopted"))
            order = card.get("order")
            if not order:
                raise Invalid("当前没有合格档，不能开试擦单")
            if not any(gear["key"] == gear_key for gear in order["gears"]):
                raise Invalid("该档不合格，不能采用")
            if gear_key == order["adopted"]:
                return card
            order["adopted"] = gear_key
            order["generation"] = int(order["generation"]) + 1
            order["receipt"] = None
            card["revision"] += 1
            self.commit(self.folder(key), card)
            return card

    def confirm_receipt(self, key, value):
        with self.lock:
            body = object_value(value, "收件请求")
            card = self.read(key, integer(body.get("revision"), "工作版本", 1))
            order = card.get("order")
            receipt_id = trial.validate_receipt_card(order, key, body.get("receipt_card_id"), identifier)
            receipt_card = self.read(receipt_id)
            gear = trial.adopted_gear(order)
            if (receipt_card["width"], receipt_card["height"]) != (card["width"], card["height"]):
                raise Invalid("实收照尺寸与旧单不一致，不能按同机位同测量框核件")
            # 同机位、同测量框和阈值：沿用旧单原卡的测量设置。
            settings = card["settings"]
            result = sample.report(sample.pixels(self.folder(receipt_id) / "capture.png"), settings)
            counts = {int(row["y"]): int(row["pale_pixels"]) for row in result["rows"]}
            y = gear["wipe_guarantee_y"]
            if y not in counts:
                raise Invalid("实收照的试擦保证签位不在测量框内，待核")
            observed = counts[y]
            original = gear["wipe_guarantee"]
            passed = observed >= original
            receipt = {
                "state": "confirmed" if passed else "failed",
                "receipt_card_id": receipt_id,
                "receipt_card_name": receipt_card["name"],
                "guarantee_sig": gear["wipe_guarantee_sig"],
                "guarantee_y": y,
                "original_pale_pixels": original,
                "observed_pale_pixels": observed,
                "generation": order["generation"],
            }
            order["receipt"] = receipt
            card["revision"] += 1
            self.commit(self.folder(key), card)
            return card, receipt

    def return_receipt(self, key, value):
        with self.lock:
            body = object_value(value, "回件请求")
            card = self.read(key, integer(body.get("revision"), "工作版本", 1))
            order = card.get("order")
            if not order:
                raise Invalid("这张砖样卡还没有试擦单")
            order["receipt"] = {"state": "returned", "generation": order["generation"]}
            card["revision"] += 1
            self.commit(self.folder(key), card)
            return card

    def evaluate(self, key, revision=None):
        with self.lock:
            card = self.read(key, revision)
            result = sample.report(sample.pixels(self.photo(key)), card["settings"])
            return card, trial.evaluate(result["rows"])

    def photo(self, key):
        return self.folder(key) / "capture.png"
