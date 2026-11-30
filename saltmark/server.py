"""Serve brick coverage observations and the source-photo preparation workspace."""

from io import BytesIO
import os
from pathlib import Path

from flask import Blueprint, jsonify, render_template, request, send_file, url_for

from image_lab import create_app as preparation_app
from image_lab.validation import Invalid, integer, object_value

from . import exports, sample
from .store import Cards


def download(data, mime, filename):
    return send_file(BytesIO(data), mimetype=mime, max_age=0, download_name=filename, as_attachment=True)


def create_app(directory=None):
    root = Path(directory or os.environ.get("SALTMARK_DATA", ".saltmark-data")).resolve()
    desk = preparation_app(root / "prepare")
    cards = Cards(root / "cards")
    api = Blueprint("saltmark", __name__, url_prefix="/saltmark")

    @desk.get("/")
    def home():
        return render_template("saltmark.html")

    @api.get("/health")
    def health():
        return jsonify(status="ok", app="saltmark")

    @api.get("/cards")
    def listing():
        return jsonify(cards=cards.list())

    @api.post("/cards")
    def create():
        request.max_content_length = 20 * 1024 * 1024
        upload = request.files.get("photo")
        if not upload or not upload.filename:
            raise Invalid("请选择砖样原照")
        size, image = sample.decode(upload.stream.read(sample.MAX_IMAGE_BYTES + 1))
        return jsonify(cards.create(request.form.get("name", ""), Path(upload.filename).name[:140],
                                    size, image, sample.defaults(size))), 201

    @api.post("/practice")
    def practice():
        return jsonify(cards.demo()), 201

    @api.route("/cards/<key>", methods=["GET", "PATCH"])
    def card(key):
        if request.method == "PATCH":
            card, evaluation = cards.update(key, object_value(request.get_json(silent=True), "砖样卡设置"))
            return jsonify({**card, "trial": evaluation})
        return jsonify(cards.read(key))

    @api.post("/cards/<key>/trial/gear")
    def trial_gear(key):
        return jsonify(cards.adopt_gear(key, request.get_json(silent=True) or {}))

    @api.post("/cards/<key>/trial/receipt")
    def trial_receipt(key):
        card, receipt = cards.confirm_receipt(key, request.get_json(silent=True) or {})
        return jsonify({**card, "receipt": receipt})

    @api.post("/cards/<key>/trial/return")
    def trial_return(key):
        return jsonify(cards.return_receipt(key, request.get_json(silent=True) or {}))

    @api.get("/cards/<key>/capture.png")
    def capture(key):
        return send_file(cards.photo(key), mimetype="image/png", conditional=True)

    def measurement(key):
        card, evaluation = cards.evaluate(key, request.args.get("revision"))
        image = sample.pixels(cards.photo(key))
        return card, image, sample.report(image, card["settings"]), evaluation

    @api.get("/cards/<key>/measurement")
    def measurement_json(key):
        card, _, result, evaluation = measurement(key)
        return jsonify(revision=card["revision"], trial=evaluation, order=card.get("order"), **result)

    @api.get("/cards/<key>/probe")
    def probe(key):
        card = cards.read(key, request.args.get("revision"))
        x = integer(request.args.get("x"), "X", 0, card["width"] - 1)
        y = integer(request.args.get("y"), "Y", 0, card["height"] - 1)
        return jsonify(sample.point(sample.pixels(cards.photo(key)), x, y, card["settings"]))

    @api.get("/cards/<key>/export/profile.csv")
    def profile(key):
        _, _, result, _ = measurement(key)
        return download(exports.trace_table(result), "text/csv", "salt-profile.csv")

    @api.get("/cards/<key>/export/proof.png")
    def proof(key):
        card, image, result, _ = measurement(key)
        return download(exports.proof(image, card, result), "image/png", "salt-proof.png")

    @api.get("/cards/<key>/export/observation.zip")
    def bundle(key):
        card, image, result, _ = measurement(key)
        package = exports.package(card, cards.photo(key).read_bytes(), image, result)
        return download(package, "application/zip", f"saltmark-r{card['revision']}.zip")

    @api.post("/cards/<key>/prepare")
    def prepare(key):
        card = cards.read(key, request.args.get("revision"))
        image = sample.pixels(cards.photo(key)).astype("float32") / 255
        services = desk.extensions
        asset = services["assets"].put(image, card["photo_name"])
        project = services["store"].create(f'{card["name"]} · 原片准备')
        services["frames"].add(project["id"], project["revision"], [asset["id"]])
        return jsonify(url=url_for("index", project=project["id"])), 201

    desk.register_blueprint(api)
    return desk
