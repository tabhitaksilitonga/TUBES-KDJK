"""
GirlsLink Web - chat Peer-to-Peer (Flask + HTTP)

Setiap node = SERVER (menerima) + CLIENT (mengirim) sekaligus.
Tidak ada server pusat: pesan dikirim langsung antar laptop lewat HTTP POST.

Endpoint antar-peer (sesuai slide):
  POST /hello    -> kenalan + tukar daftar peer (peer discovery)
  POST /message  -> terima pesan {id, dari, isi, waktu, ...}

Alur pesan:
1. Tambah peer (IP:port teman) -> node kirim POST /hello
2. Ketik pesan                  -> node kirim HTTP POST /message ke peer
3. Peer menerima di /message, simpan, tampilkan di UI
4. Pesan grup diteruskan lagi ke peer lain (flooding)
5. Setiap pesan punya ID unik, jadi tidak diterima dua kali
6. Peer yang belum saling kenal otomatis dikenalkan (mesh), jadi kalau satu
     node mati, node lain tetap bisa chat.

Jalankan:  python app.py            (port 3000)
           python app.py 3001 Syifa (port 3001, nama Syifa)
atau lewat environment variable PEERLINK_PORT dan PEERLINK_NAME.
"""
import base64
import binascii
import json
import os
import re
import socket
import sqlite3
import sys
import threading
import time
import uuid
from datetime import datetime

import requests
from flask import Flask, jsonify, render_template, request, send_file

# ------------------------------------------------------------------ konfigurasi
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _setting(index, env, default):
    if len(sys.argv) > index:
        return sys.argv[index]
    return os.environ.get(env, default)


try:
    SERVER_PORT = int(_setting(1, "PEERLINK_PORT", "3000"))
    if not 1 <= SERVER_PORT <= 65535:
        raise ValueError
except ValueError:
    sys.exit("Port harus angka 1-65535. Contoh: python app.py 3000 Fadila")

DEFAULT_NAME = _setting(2, "PEERLINK_NAME", "") or ""
DB_PATH = os.path.join(BASE_DIR, f"peerlink_{SERVER_PORT}.db")
FILES_DIR = os.path.join(BASE_DIR, "received_files", str(SERVER_PORT))
os.makedirs(FILES_DIR, exist_ok=True)

HTTP_TIMEOUT = 4              # detik, batas waktu kirim ke peer
MONITOR_INTERVAL = 5          # detik, cek peer online + tukar daftar peer
MAX_TEXT = 2000
MAX_FILE = 8 * 1024 * 1024    # 8 MB per file
ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
ADDR_RE = re.compile(r"^[A-Za-z0-9.\-]+:\d{1,5}$")

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE * 2   # base64 lebih besar ~33%


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def now_iso():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def lan_ip():
    """IP laptop di LAN/hotspot (tidak mengirim paket apa pun)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


MY_IP = lan_ip()
LOCAL_IPS = {"127.0.0.1", "::1", "::ffff:127.0.0.1", MY_IP}


def clean_name(name, fallback="Peer"):
    name = re.sub(r"\s+", " ", str(name or "")).strip()[:40]
    return name or fallback


def parse_address(text):
    """'192.168.1.5:3000' atau 'http://192.168.1.5:3000/' -> '192.168.1.5:3000'."""
    if not isinstance(text, str):
        raise ValueError("Alamat tidak valid.")
    t = re.sub(r"^https?://", "", text.strip()).rstrip("/")
    if not ADDR_RE.match(t) or not 1 <= int(t.rsplit(":", 1)[1]) <= 65535:
        raise ValueError("Format alamat: IP:port, contoh 192.168.1.5:3000")
    return t


def safe_filename(name):
    name = os.path.basename(str(name or "").replace("\\", "/"))
    name = re.sub(r"[^\w.\- ()]", "_", name).strip(" .")[:100]
    return name or "file"


class PeerError(Exception):
    pass


http = requests.Session()
http.trust_env = False      # abaikan proxy sistem, ini komunikasi LAN


def post_json(address, path, payload):
    resp = http.post(f"http://{address}{path}", json=payload, timeout=HTTP_TIMEOUT)
    resp.raise_for_status()
    return resp.json()


# -------------------------------------------------------------------- database
class Store:
    def __init__(self, path):
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        with self.lock:
            self.db.executescript(
                """
                CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE IF NOT EXISTS peers(
                    id TEXT PRIMARY KEY, name TEXT, address TEXT);
                CREATE TABLE IF NOT EXISTS messages(
                    id TEXT PRIMARY KEY, convo TEXT, dari TEXT, dari_id TEXT,
                    isi TEXT, waktu TEXT, kind TEXT DEFAULT 'text',
                    filename TEXT, filepath TEXT, filesize INTEGER);
                CREATE INDEX IF NOT EXISTS idx_msg_convo ON messages(convo);
                """
            )
            self.db.commit()

    def get_meta(self, key):
        with self.lock:
            row = self.db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row["value"] if row else None

    def set_meta(self, key, value):
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key, value))
            self.db.commit()

    def save_peer(self, pid, name, address):
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO peers VALUES(?,?,?)", (pid, name, address))
            self.db.commit()

    def load_peers(self):
        with self.lock:
            return [dict(r) for r in self.db.execute("SELECT * FROM peers")]

    def add_message(self, m, convo):
        """True kalau pesan baru; False kalau ID-nya sudah pernah diterima."""
        with self.lock:
            cur = self.db.execute(
                "INSERT OR IGNORE INTO messages(id,convo,dari,dari_id,isi,waktu,kind,"
                "filename,filepath,filesize) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (m["id"], convo, m["dari"], m["dari_id"], m["isi"], m["waktu"],
                 m.get("kind", "text"), m.get("filename"), m.get("filepath"),
                 m.get("filesize")),
            )
            self.db.commit()
            return cur.rowcount == 1

    def has_message(self, mid):
        with self.lock:
            return self.db.execute("SELECT 1 FROM messages WHERE id=?", (mid,)).fetchone() is not None

    def get_message(self, mid):
        with self.lock:
            row = self.db.execute("SELECT * FROM messages WHERE id=?", (mid,)).fetchone()
        return dict(row) if row else None

    def messages(self, convo, limit=300):
        with self.lock:
            rows = self.db.execute(
                "SELECT * FROM (SELECT rowid AS r, * FROM messages WHERE convo=? "
                "ORDER BY rowid DESC LIMIT ?) ORDER BY r",
                (convo, limit),
            ).fetchall()
        return [dict(r) for r in rows]

    def counts(self):
        with self.lock:
            rows = self.db.execute(
                "SELECT convo, COUNT(*) AS c FROM messages GROUP BY convo"
            ).fetchall()
        return {r["convo"]: r["c"] for r in rows}


# ------------------------------------------------------------------------ node
class Node:
    def __init__(self):
        self.store = Store(DB_PATH)
        self.id = self.store.get_meta("id")
        if not self.id:
            self.id = uuid.uuid4().hex
            self.store.set_meta("id", self.id)
        if DEFAULT_NAME:
            self.store.set_meta("name", clean_name(DEFAULT_NAME))
        self.name = self.store.get_meta("name") or f"Peer{SERVER_PORT}"
        self.lock = threading.RLock()
        self.peers = {}          # id -> {id, name, address, online}
        self.connecting = set()  # alamat yang sedang dihubungi
        self.signals = []        # antrean sinyal WebRTC sementara di memori
        for p in self.store.load_peers():
            self.peers[p["id"]] = {**p, "online": False}

    # ---- daftar peer
    def snapshot_peers(self):
        with self.lock:
            items = [dict(p) for p in self.peers.values()]
        return sorted(items, key=lambda p: p["name"].lower())

    def upsert_peer(self, pid, name, address, keep_online_address=False):
        name = clean_name(name)
        with self.lock:
            p = self.peers.get(pid)
            if p is None:
                p = {"id": pid, "name": name, "address": address, "online": True}
                self.peers[pid] = p
                is_new, changed = True, True
            else:
                is_new = False
                if keep_online_address and p["online"]:
                    address = p["address"]
                changed = (p["name"], p["address"]) != (name, address)
                p.update(name=name, address=address, online=True)
            snap = dict(p)
        if changed:
            self.store.save_peer(pid, name, address)
        if is_new:
            log(f"Peer baru: {name} ({address})")
        return snap

    def mark_online(self, pid):
        with self.lock:
            if pid in self.peers:
                self.peers[pid]["online"] = True

    def mark_offline_address(self, address):
        with self.lock:
            for p in self.peers.values():
                if p["address"] == address and p["online"]:
                    p["online"] = False
                    log(f"{p['name']} offline")

    def hello_payload(self):
        online = [
            {"id": p["id"], "name": p["name"], "address": p["address"]}
            for p in self.snapshot_peers() if p["online"]
        ]
        return {"id": self.id, "nama": self.name, "name": self.name,
                "port": SERVER_PORT, "peers": online}

    # ---- /hello: kenalan + peer discovery
    def hello(self, address):
        try:
            resp = post_json(address, "/hello", self.hello_payload())
        except (requests.RequestException, ValueError) as exc:
            self.mark_offline_address(address)
            raise PeerError(f"Tidak bisa terhubung ke {address}") from exc
        pid = resp.get("id") if isinstance(resp, dict) else None
        if not isinstance(pid, str) or not ID_RE.match(pid):
            raise PeerError("Balasan peer tidak valid (bukan node GirlsLink).")
        if pid == self.id:
            raise PeerError("Itu alamat node kamu sendiri.")
        peer = self.upsert_peer(pid, resp.get("nama") or resp.get("name"), address)
        self.discover(resp.get("peers"))
        return peer

    def discover(self, items):
        """Hubungi peer yang belum dikenal -> terbentuk mesh otomatis."""
        if not isinstance(items, list):
            return
        for it in items[:50]:
            try:
                pid, addr = it["id"], parse_address(it["address"])
            except (KeyError, TypeError, ValueError):
                continue
            if not isinstance(pid, str) or not ID_RE.match(pid) or pid == self.id:
                continue
            with self.lock:
                if pid in self.peers or addr in self.connecting:
                    continue
                self.connecting.add(addr)
            threading.Thread(target=self._connect_bg, args=(addr,), daemon=True).start()

    def _connect_bg(self, address):
        try:
            self.hello(address)
        except PeerError:
            pass
        finally:
            with self.lock:
                self.connecting.discard(address)

    def handle_hello(self, data, remote_ip):
        pid, port = data.get("id"), data.get("port")
        if not isinstance(pid, str) or not ID_RE.match(pid) \
                or not isinstance(port, int) or isinstance(port, bool) or not 1 <= port <= 65535:
            raise ValueError("Format hello tidak valid (butuh id dan port).")
        if pid != self.id:
            self.upsert_peer(pid, data.get("nama") or data.get("name"),
                             f"{remote_ip}:{port}", keep_online_address=True)
            self.discover(data.get("peers"))
        return self.hello_payload()

    def monitor(self):
        """Tiap beberapa detik: cek peer masih hidup + tukar daftar peer."""
        while True:
            for p in self.snapshot_peers():
                threading.Thread(target=self._connect_bg, args=(p["address"],),
                                 daemon=True).start()
            time.sleep(MONITOR_INTERVAL)

    # ---- kirim
    def deliver(self, peer, packet):
        try:
            post_json(peer["address"], "/message", packet)
            self.mark_online(peer["id"])
            return True
        except (requests.RequestException, ValueError):
            self.mark_offline_address(peer["address"])
            return False

    def fanout(self, packet, targets):
        results = []
        threads = [
            threading.Thread(target=lambda p=p: results.append(self.deliver(p, packet)))
            for p in targets
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        return sum(results)

    def send(self, ke, isi="", file=None):
        """Kirim teks (atau file) ke 'group' atau ke id peer tertentu."""
        if not isinstance(ke, str) or not (ke == "group" or ID_RE.match(ke)):
            raise ValueError("Tujuan tidak valid.")
        packet = {
            "id": uuid.uuid4().hex, "dari": self.name, "dari_id": self.id,
            "isi": isi, "waktu": now_iso(), "ke": ke, "via": self.id,
            "port": SERVER_PORT, "kind": "text",
        }
        record = dict(packet)
        if file is not None:
            fname, raw = file
            packet.update(kind="file", filename=fname,
                          data=base64.b64encode(raw).decode("ascii"))
            path = os.path.join(FILES_DIR, f"{packet['id']}_{fname}")
            with open(path, "wb") as f:
                f.write(raw)
            record.update(kind="file", filename=fname, filepath=path, filesize=len(raw))
        convo = ke
        if ke == "group":
            targets = [p for p in self.snapshot_peers() if p["online"]]
        else:
            with self.lock:
                peer = dict(self.peers[ke]) if ke in self.peers else None
            if peer is None:
                raise ValueError("Peer tidak ditemukan.")
            if not self.deliver(peer, packet):
                if file is not None:
                    os.remove(record["filepath"])
                raise ValueError(f"{peer['name']} sedang offline, pesan tidak terkirim.")
            self.store.add_message(record, convo)
            return {"delivered": 1, "total": 1}
        self.store.add_message(record, convo)
        delivered = self.fanout(packet, targets)
        return {"delivered": delivered, "total": len(targets)}

    def send_signal(self, ke, payload):
        with self.lock:
            peer = dict(self.peers[ke]) if ke in self.peers else None
        if peer is None:
            raise ValueError("Peer tidak ditemukan.")
        packet = {
            "id": uuid.uuid4().hex, "dari": self.name, "dari_id": self.id,
            "isi": json.dumps(payload), "waktu": now_iso(), "ke": ke,
            "via": self.id, "port": SERVER_PORT, "kind": "signal",
        }
        if not self.deliver(peer, packet):
            raise ValueError(f"{peer['name']} sedang offline.")

    def pop_signals(self):
        with self.lock:
            items = list(self.signals)
            self.signals.clear()
        return items

    # ---- /message: terima + teruskan
    def handle_message(self, d, remote_ip):
        mid = str(d.get("id") or "")
        isi = d.get("isi")
        if not ID_RE.match(mid) or not d.get("dari") or not d.get("waktu") \
                or not isinstance(isi, str):
            raise ValueError("Format pesan harus berisi id, dari, isi, dan waktu.")
        kind = d.get("kind") if d.get("kind") in ("file", "signal") else "text"
        if kind == "text" and (not isi.strip() or len(isi) > MAX_TEXT):
            raise ValueError("Isi pesan kosong atau terlalu panjang.")
        if kind != "signal":
            isi = isi[:MAX_TEXT]
        dari = clean_name(d.get("dari"))
        dari_id = d.get("dari_id")
        if not isinstance(dari_id, str) or not ID_RE.match(dari_id):
            dari_id = "n-" + re.sub(r"[^A-Za-z0-9_\-]", "_", dari)[:40]
        ke = d.get("ke") if isinstance(d.get("ke"), str) else "group"
        via = d.get("via") if isinstance(d.get("via"), str) and ID_RE.match(d["via"]) else dari_id
        port = d.get("port") if isinstance(d.get("port"), int) and not isinstance(d.get("port"), bool) else None

        if dari_id == self.id or self.store.has_message(mid):
            return {"status": "success", "duplicate": True, "message": "Pesan duplikat diabaikan."}
        if ke not in ("group", self.id):
            return {"status": "success", "ignored": True, "message": "Bukan untuk node ini."}

        if kind == "signal":
            if ke == self.id:
                try:
                    sig_data = json.loads(isi)
                except ValueError:
                    raise ValueError("Payload sinyal tidak valid.")
                with self.lock:
                    self.signals.append({"dari_id": dari_id, "dari": dari, "signal": sig_data})
                    self.signals = self.signals[-50:]
            return {"status": "success", "message": "Sinyal diterima."}

        record = {"id": mid, "dari": dari, "dari_id": dari_id, "isi": isi,
                  "waktu": str(d["waktu"])[:40], "kind": kind}
        if kind == "file":
            try:
                raw = base64.b64decode(d.get("data") or "", validate=True)
            except (binascii.Error, ValueError):
                raise ValueError("Data file tidak valid.")
            if not raw or len(raw) > MAX_FILE:
                raise ValueError("Ukuran file tidak valid (maks 8 MB).")
            fname = safe_filename(d.get("filename"))
            path = os.path.join(FILES_DIR, f"{mid}_{fname}")
            with open(path, "wb") as f:
                f.write(raw)
            record.update(filename=fname, filepath=path, filesize=len(raw))

        convo = "group" if ke == "group" else dari_id
        if not self.store.add_message(record, convo):
            return {"status": "success", "duplicate": True, "message": "Pesan duplikat diabaikan."}

        self.mark_online(via)
        with self.lock:
            known = dari_id in self.peers
        if ke != "group" and not known and via == dari_id and port and 1 <= port <= 65535:
            self.upsert_peer(dari_id, dari, f"{remote_ip}:{port}")
        log(f"Pesan dari {dari} ({'grup' if ke == 'group' else 'pribadi'})"
            f"{' [file ' + record['filename'] + ']' if kind == 'file' else ''}")

        if ke == "group":
            fwd = dict(d, id=mid, dari=dari, dari_id=dari_id, ke="group", via=self.id)
            targets = [p for p in self.snapshot_peers()
                       if p["online"] and p["id"] not in (dari_id, via)]
            if targets:
                threading.Thread(target=self.fanout, args=(fwd, targets), daemon=True).start()
        return {"status": "success", "message": "Pesan berhasil diterima!"}

    # ---- untuk UI
    def state(self, convo):
        msgs = [{
            "id": m["id"], "dari": m["dari"], "isi": m["isi"], "waktu": m["waktu"],
            "mine": m["dari_id"] == self.id, "kind": m["kind"] or "text",
            "filename": m["filename"], "filesize": m["filesize"],
        } for m in self.store.messages(convo)]
        peers = [{k: p[k] for k in ("id", "name", "address", "online")}
                 for p in self.snapshot_peers()]
        return {"username": self.name, "id": self.id, "address": f"{MY_IP}:{SERVER_PORT}",
                "port": SERVER_PORT, "peers": peers, "convo": convo,
                "messages": msgs, "counts": self.store.counts(), "signals": self.pop_signals()}

    def rename(self, name):
        self.name = clean_name(name, self.name)
        self.store.set_meta("name", self.name)
        for p in self.snapshot_peers():
            threading.Thread(target=self._connect_bg, args=(p["address"],), daemon=True).start()
        return self.name


node = Node()


# ---------------------------------------------------------------------- routes
def is_local_request():
    """API UI hanya untuk pemilik node (browser di laptop ini)."""
    if request.remote_addr not in LOCAL_IPS:
        return False
    origin = request.headers.get("Origin")
    return not origin or origin.split("://", 1)[-1] == request.host


def local_only(view):
    def wrapper(*args, **kwargs):
        if not is_local_request():
            return jsonify(status="error", message="Hanya untuk pemilik node (localhost)."), 403
        return view(*args, **kwargs)
    wrapper.__name__ = view.__name__
    return wrapper


def body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


@app.get("/")
def home():
    return render_template("index.html", username=node.name, port=SERVER_PORT)


# ---- endpoint antar peer
@app.post("/hello")
def hello():
    try:
        return jsonify(status="success", message="Peer berhasil terhubung!",
                       **node.handle_hello(body(), request.remote_addr))
    except ValueError as exc:
        return jsonify(status="error", message=str(exc)), 400


@app.post("/message")
def receive_message():
    try:
        return jsonify(node.handle_message(body(), request.remote_addr))
    except ValueError as exc:
        return jsonify(status="error", message=str(exc)), 400


# ---- API untuk UI (hanya localhost)
@app.post("/api/connect")
@local_only
def connect_peer():
    try:
        address = parse_address(body().get("address") or body().get("url"))
        peer = node.hello(address)
        return jsonify(status="success", message=f"Berhasil terhubung dengan {peer['name']}.", peer=peer)
    except ValueError as exc:
        return jsonify(status="error", message=str(exc)), 400
    except PeerError as exc:
        return jsonify(status="error", message=str(exc)), 502


@app.get("/api/state")
@local_only
def get_state():
    convo = str(request.args.get("convo", "group"))[:64]
    return jsonify(node.state(convo))


@app.post("/api/send")
@local_only
def send_message():
    data = body()
    isi = str(data.get("isi", "")).strip()
    if not isi:
        return jsonify(status="error", message="Pesan tidak boleh kosong."), 400
    if len(isi) > MAX_TEXT:
        return jsonify(status="error", message=f"Pesan maksimal {MAX_TEXT} karakter."), 400
    try:
        return jsonify(status="success", **node.send(data.get("ke", "group"), isi=isi))
    except ValueError as exc:
        return jsonify(status="error", message=str(exc)), 400


@app.post("/api/send-file")
@local_only
def send_file_route():
    upload = request.files.get("file")
    if upload is None:
        return jsonify(status="error", message="Pilih file dulu."), 400
    raw = upload.read(MAX_FILE + 1)
    if not raw:
        return jsonify(status="error", message="File kosong."), 400
    if len(raw) > MAX_FILE:
        return jsonify(status="error", message="File terlalu besar (maks 8 MB)."), 400
    try:
        result = node.send(request.form.get("ke", "group"), isi="",
                           file=(safe_filename(upload.filename), raw))
        return jsonify(status="success", **result)
    except ValueError as exc:
        return jsonify(status="error", message=str(exc)), 400


@app.post("/api/rename")
@local_only
def rename():
    return jsonify(status="success", name=node.rename(body().get("name")))


@app.post("/api/signal")
@local_only
def send_signal_route():
    data = body()
    ke = str(data.get("ke", ""))
    signal = data.get("signal")
    if not ID_RE.match(ke) or not isinstance(signal, dict):
        return jsonify(status="error", message="Target atau sinyal tidak valid."), 400
    try:
        node.send_signal(ke, signal)
        return jsonify(status="success")
    except ValueError as exc:
        return jsonify(status="error", message=str(exc)), 400


@app.get("/api/files/<mid>")
@local_only
def download(mid):
    m = node.store.get_message(mid) if ID_RE.match(mid) else None
    if not m or m["kind"] != "file" or not m["filepath"] or not os.path.isfile(m["filepath"]):
        return jsonify(status="error", message="File tidak ditemukan."), 404
    force_download = request.args.get("download") == "1"
    return send_file(m["filepath"], as_attachment=force_download, download_name=m["filename"])


@app.errorhandler(413)
def too_large(_):
    return jsonify(status="error", message="Data terlalu besar (maks 8 MB per file)."), 413


if __name__ == "__main__":
    threading.Thread(target=node.monitor, daemon=True).start()
    print("=" * 58)
    print(f" GirlsLink aktif sebagai '{node.name}'")
    print(f" Buka UI      : http://localhost:{SERVER_PORT}")
    print(f" Alamat kamu  : {MY_IP}:{SERVER_PORT}   (kasih ke teman)")
    print("=" * 58, flush=True)
    app.run(host="0.0.0.0", port=SERVER_PORT, debug=False, threaded=True)