"""PostgreSQL login, protected pages and the bookstore JSON API."""
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import parse_qs, unquote, urlsplit

from database import Store, TABLES, InputError, connect
from reporting import configure_logging, failure, friendly_error, success

ROOT = Path(__file__).resolve().parent
SESSION_TTL = 1800
MAX_SESSIONS = 16
MAX_REQUESTS = 32
SESSIONS = {}
SESSIONS_LOCK = threading.Lock()
PENDING_LOGINS = 0
PAGES = {"/home", "/browse", "/add", "/edit"}
STATIC = {"/ui.js": ("ui.js", "application/javascript"), "/style.css": ("style.css", "text/css")}
ASSET_TYPES = {".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2"}


def close_connection(session):
    with session["lock"]:
        session["connection"].close()


def expire_sessions():
    now = time.monotonic()
    with SESSIONS_LOCK:
        expired = [SESSIONS.pop(key) for key in list(SESSIONS)
                   if now - SESSIONS[key]["touched"] > SESSION_TTL]
    for session in expired:
        close_connection(session)


def dispatch_operation(store, data):
    action, table = data.get("action"), data.get("table")
    if action == "select":
        return store.select(table, data.get("filters", {}))
    if action == "update_one":
        return store.update_one(table, data.get("id"), data.get("changes"))
    if action == "update_many":
        return store.update_many(table, data.get("column"), data.get("values"), data.get("changes"))
    if action == "insert_one":
        return store.insert_one(table, data.get("data"))
    if action == "insert_many":
        return store.insert_many(table, data.get("rows"))
    if action == "insert_linked":
        return store.insert_linked(data.get("author"), data.get("book"))
    if action == "insert_order_batch":
        return store.insert_order_batch(data.get("customer"), data.get("orders"))
    raise InputError("Неизвестная операция.")


def reject_constant(value):
    raise ValueError("Invalid JSON number")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def respond(self, status, payload, *, cookie=None, content_type="application/json", location=None):
        body = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        if content_type.startswith("text/") or content_type in {"application/json", "application/javascript"}:
            content_type += "; charset=utf-8"
        for key, value in {
            "Content-Type": content_type, "Content-Length": str(len(body)),
            "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
            "Referrer-Policy": "same-origin",
        }.items():
            self.send_header(key, value)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        if location:
            self.send_header("Location", location)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def redirect(self, location):
        self.respond(302, b"", content_type="text/html", location=location)

    def session_token(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            return cookie["bookstore_session"].value if "bookstore_session" in cookie else ""
        except Exception:
            return ""

    def get_session(self):
        expire_sessions()
        with SESSIONS_LOCK:
            session = SESSIONS.get(self.session_token())
            if session:
                session["touched"] = time.monotonic()
            return session

    def send_file(self, path, content_type, *, status=200):
        try:
            body = path.read_bytes()
        except OSError:
            self.respond(404, {"error": "Файл не найден."})
            return
        self.respond(status, body, content_type=content_type)

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        if path in STATIC:
            filename, content_type = STATIC[path]
            self.send_file(ROOT / filename, content_type)
            return
        if path.startswith("/assets/"):
            relative = unquote(path[len("/assets/"):])
            try:
                assets = (ROOT / "assets").resolve()
                target = (assets / relative).resolve()
            except (OSError, ValueError):
                self.respond(404, {"error": "Файл не найден."})
                return
            if "\\" in relative or ":" in relative or not target.is_relative_to(assets) or target.suffix.lower() not in ASSET_TYPES:
                self.respond(404, {"error": "Файл не найден."})
            else:
                self.send_file(target, ASSET_TYPES[target.suffix.lower()])
            return
        session = self.get_session()
        if path == "/":
            self.redirect("/home" if session else "/login")
        elif path == "/login":
            if session:
                self.redirect("/home")
            else:
                self.send_file(ROOT / "index.html", "text/html")
        elif path in PAGES:
            if not session:
                self.redirect("/login")
                return
            tables = parse_qs(url.query, keep_blank_values=True).get("table", [])
            if path != "/home" and tables and (len(tables) != 1 or tables[0] not in TABLES):
                self.send_file(ROOT / "index.html", "text/html", status=400)
                return
            self.send_file(ROOT / "index.html", "text/html")
        elif path == "/api/session":
            if not session:
                self.respond(401, {"error": "Войдите в базу данных."})
            else:
                self.respond(200, {"username": session["username"], "csrf": session["csrf"], "tables": TABLES})
        else:
            self.respond(404, {"error": "Страница не найдена."})

    def do_POST(self):
        path = urlsplit(self.path).path
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + self.headers.get("Host", ""):
            if path == "/api/login":
                failure("LOGIN_FAILED origin")
            self.respond(403, {"error": "Откройте приложение с его локального адреса."})
            return
        if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
            if path == "/api/login":
                failure("LOGIN_FAILED content_type")
            self.respond(415, {"error": "Ожидается JSON."})
            return
        try:
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) != 1 or self.headers.get("Transfer-Encoding"):
                raise ValueError()
            length = int(lengths[0])
            if not 0 < length <= 65536:
                raise ValueError()
            data = json.loads(self.rfile.read(length), parse_constant=reject_constant, object_pairs_hook=unique_object)
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, OSError, RecursionError):
            if path == "/api/login":
                failure("LOGIN_FAILED malformed_request")
            self.respond(400, {"error": "Некорректный запрос. Проверьте введённые данные."})
            return
        if path == "/api/login":
            self.login(data)
            return
        if path not in {"/api/operation", "/api/logout"}:
            self.respond(404, {"error": "Операция не найдена."})
            return
        session = self.get_session()
        if not session:
            self.respond(401, {"error": "Сеанс завершён. Войдите снова."})
            return
        supplied = self.headers.get("X-CSRF-Token", "").encode("utf-8")
        if not secrets.compare_digest(supplied, session["csrf"].encode("utf-8")):
            self.respond(403, {"error": "Обновите страницу и повторите операцию."})
            return
        with session["lock"]:
            token = self.session_token()
            with SESSIONS_LOCK:
                active = SESSIONS.get(token) is session
                if active and path == "/api/logout":
                    SESSIONS.pop(token)
            if not active:
                self.respond(401, {"error": "Сеанс завершён. Войдите снова."})
                return
            if path == "/api/logout":
                session["connection"].close()
                self.respond(200, {"ok": True}, cookie="bookstore_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0")
                return
            try:
                result = dispatch_operation(Store(session["connection"]), data)
            except Exception as error:
                failure("OPERATION_FAILED")
                self.respond(400, {"error": friendly_error(error)})
                return
        success("Веб-операция с данными завершена.")
        self.respond(200, {"result": result})

    def login(self, data):
        global PENDING_LOGINS
        if set(data) != {"username", "password"} or any(not isinstance(value, str) for value in data.values()):
            failure("LOGIN_FAILED invalid_fields")
            self.respond(400, {"error": "Введите логин и пароль."})
            return
        expire_sessions()
        with SESSIONS_LOCK:
            capacity = len(SESSIONS) + PENDING_LOGINS < MAX_SESSIONS
            if capacity:
                PENDING_LOGINS += 1
        if not capacity:
            failure("LOGIN_FAILED session_limit")
            self.respond(503, {"error": "Достигнут лимит сеансов. Завершите лишний сеанс или повторите позже."})
            return
        try:
            connection = connect(data["username"], data["password"])
        except Exception:
            with SESSIONS_LOCK:
                PENDING_LOGINS -= 1
            failure("LOGIN_FAILED authentication")
            self.respond(401, {"error": "Вход не выполнен. Проверьте логин, пароль и доступность базы данных."})
            return
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        with SESSIONS_LOCK:
            PENDING_LOGINS -= 1
            old = SESSIONS.pop(self.session_token(), None)
            SESSIONS[token] = {"connection": connection, "username": data["username"], "csrf": csrf,
                               "touched": time.monotonic(), "lock": threading.Lock()}
        if old:
            close_connection(old)
        success("LOGIN_SUCCESS Подключение к базе данных успешно.")
        self.respond(200, {"username": data["username"], "csrf": csrf, "tables": TABLES},
                     cookie=f"bookstore_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_TTL}")

    def log_message(self, format, *args):
        # The default access log may contain attacker-controlled URLs and values.
        pass


class LimitedHTTPServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, *args, **kwargs):
        self.slots = threading.BoundedSemaphore(MAX_REQUESTS)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        failure("HTTP_REQUEST_FAILED")


if __name__ == "__main__":
    configure_logging()
    def cleanup():
        while True:
            time.sleep(60)
            expire_sessions()
    threading.Thread(target=cleanup, daemon=True).start()
    success("Книжный магазин http://localhost:8087")
    LimitedHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
