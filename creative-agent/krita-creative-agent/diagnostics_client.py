"""MCP access to the existing companion's local diagnostic socket (a named pipe on Windows)."""
import http.client
import io
import json
import os
from pathlib import Path
import time
from urllib.parse import urlencode
import httpx


class _PipeReader(io.RawIOBase):
    """A pipe's read end for http.client: the server closing the pipe (a broken pipe on Windows) is the end of the data."""
    def __init__(self, stream):
        self.stream = stream

    def readable(self):
        return True

    def readinto(self, buffer):
        try:
            return self.stream.readinto(buffer) or 0
        except BrokenPipeError:
            return 0


class _PipeSocket:
    """The little of a socket http.client uses, over a duplex byte stream (a Windows named pipe opened as a file)."""
    def __init__(self, stream):
        self.stream = stream

    def sendall(self, data):
        self.stream.write(data)

    def makefile(self, *_args, **_kwargs):
        return io.BufferedReader(_PipeReader(self.stream))

    def close(self):
        self.stream.close()


def open_pipe(path, timeout=30):
    """Opens a named pipe, waiting while all its instances are busy (ERROR_PIPE_BUSY)."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            return open(path, 'r+b', buffering=0)
        except OSError as error:
            if getattr(error, 'winerror', None) != 231 or time.monotonic() > deadline:
                raise
            time.sleep(0.05)


def pipe_request(stream, method, route, params=None, timeout=30, body=None):
    """One HTTP request over a duplex stream (a JSON body if given); returns (status, decoded JSON body)."""
    connection = http.client.HTTPConnection('localhost', timeout=timeout)
    connection.sock = _PipeSocket(stream)                 # already connected: http.client never dials
    headers = {'Connection': 'close'}
    payload = None
    if body is not None:
        payload, headers['Content-Type'] = json.dumps(body).encode('utf-8'), 'application/json'
    try:
        connection.request(method, route + ('?' + urlencode(params) if params else ''), body=payload, headers=headers)
        response = connection.getresponse()
        return response.status, json.loads(response.read().decode('utf-8'))
    finally:
        connection.close()


def state_directory(value=""):
    if value:
        return Path(value).expanduser().resolve()
    config = os.environ.get("KRITA_CREATIVE_CONFIG")
    candidates = [Path(config)] if config else [
        Path.home() / "Library/Application Support/krita/pykrita/kritamcp/creative-agent-config.json",
        Path(__file__).parent / ".local-config.json",
    ]
    for path in candidates:
        if path.is_file():
            return Path(json.loads(path.read_text(encoding='utf-8'))["output"]).expanduser().resolve()
    raise ValueError("Supply state_directory: the project's .creative-agent folder.")


def diagnostic_request(route, state_directory_path="", method="GET", params=None):
    directory = None
    try:
        directory = state_directory(state_directory_path)
        endpoint = json.loads((directory / "diagnostics-endpoint.json").read_text(encoding='utf-8'))
        if os.name == "nt":                                  # the companion listens on a named pipe (live-diagnostics.mjs)
            status, body = pipe_request(open_pipe(endpoint["socket"]), method, route, params)
            if status == 409 or 200 <= status < 300:          # 409: a refusal (the agent is painting), not a lost companion
                return body
            raise ValueError("diagnostics answered %d" % status)
        transport = httpx.HTTPTransport(uds=endpoint["socket"])
        with httpx.Client(transport=transport, timeout=30, trust_env=False) as client:
            response = client.request(method, "http://localhost" + route, params=params)
            if response.status_code == 409:                  # a refusal (the agent is painting), not a lost companion
                return response.json()
            response.raise_for_status()
            return response.json()
    except (OSError, ValueError, KeyError, httpx.HTTPError, http.client.HTTPException):
        result = {"error_code": "diagnostics_unavailable", "live": False,
                  "error": "Cannot reach the live companion diagnostics. Open the updated Creative Agent panel, or supply its project's .creative-agent directory."}
        if directory:
            report = directory / "diagnostics/latest.json"
            if report.is_file():
                result["previous_report"] = str(report)
                result["previous_report_is_live"] = False
            log = directory / "diagnostic-events.jsonl"
            if log.is_file():
                result["persisted_timeline"] = str(log)
        return result


def register_diagnostic_tools(mcp):
    @mcp.tool()
    def creative_inspect_state(state_directory: str = "") -> dict:
        """Inspect the running companion: builds, document, stage, pending work and errors.

        Optional state_directory selects the project's .creative-agent folder.
        Reads live memory without starting a model request or changing artwork.
        Panel and bridge metadata are the last reported snapshots, with freshness labels.
        """
        return diagnostic_request("/state", state_directory)

    @mcp.tool()
    def creative_recent_events(state_directory: str = "", after: int = 0, limit: int = 100) -> dict:
        """Read timestamped model/tool/native/save/review events from the live companion.

        Pass the last received sequence as after; reset after to zero when instance changes.
        limit is 1–500. Native request IDs pair dispatch/results; tool IDs link model tools.
        A save receipt may refer to an existing checkpoint; it is not proof of a new save.
        """
        if after < 0 or not 1 <= limit <= 500:
            return {"error_code": "invalid_arguments", "error": "after must be nonnegative; limit must be 1–500"}
        return diagnostic_request("/events", state_directory, params={"after": after, "limit": limit})

    @mcp.tool()
    def creative_collect_report(state_directory: str = "") -> dict:
        """Collect a local troubleshooting report and return its file path.

        Includes live state, event timeline, saved conversation, native operation records
        and Python errors. Redacts credentials and omits image bytes and artwork.
        No upload, painting, model request, restart, or replay. May capture ongoing work.
        If the companion is unavailable, returns available previous evidence paths as stale.
        """
        return diagnostic_request("/report", state_directory, method="POST")

    @mcp.tool()
    def creative_end_chat(state_directory: str = "") -> dict:
        """End the companion's current chat, as the panel's End button does, so Krita is free for a check.

        Refused (error_code busy) while the agent is painting: nothing is stopped or ended then.
        The painting and the chat's record are kept; the artist can reopen the chat from the panel.
        Returns ended: the chat id, or null when no chat was open.
        """
        return diagnostic_request("/end", state_directory, method="POST")
