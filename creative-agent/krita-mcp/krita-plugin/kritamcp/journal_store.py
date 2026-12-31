"""Native painting receipts live in SurrealKV. One private child owns each open journal."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import weakref

FILENAME = 'paint-journal'
_hosts = weakref.WeakValueDictionary()


def _runtime():
    plugin = Path(__file__).resolve().parent
    # An uninstalled checkout uses its adjacent companion with the locked dependencies.
    source = plugin.parents[2] / 'krita-creative-agent' / 'src' / 'journal-host.mjs'
    if source.is_file() and (plugin.parents[2] / 'krita-creative-agent' / 'package.json').is_file():
        return shutil.which('node'), str(source)
    from . import bundled_release
    from .qt_compat import QCoreApplication, QStandardPaths, scoped
    app = bundled_release.app_data_dir(
        QStandardPaths.writableLocation(scoped(QStandardPaths, 'StandardLocation', 'GenericDataLocation')),
        QCoreApplication.organizationName())
    config = bundled_release.load_config(bundled_release.resolve_config(plugin, app))
    return config['node'], str(Path(config['companion']).with_name('journal-host.mjs'))


class _Host:
    def __init__(self, directory):
        node, script = _runtime()
        self.child = subprocess.Popen([node, script, directory], stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, text=True, encoding='utf-8')
        try:
            data = self.receive()
            self.operations = {r['operation_id']: (r['fingerprint'], r['receipt']) for r in data['operations']}
            self.passes = {r['seq']: r['entry'] for r in data['passes']}
        except Exception:
            self.close()
            raise

    def receive(self):
        line = self.child.stdout.readline()
        if not line:
            raise RuntimeError('The painting journal closed unexpectedly. Inspect the last operation before resuming.')
        result = json.loads(line)
        if 'error' in result:
            raise RuntimeError(result['error'])
        return result

    def commit(self, **changes):
        self.child.stdin.write(json.dumps(changes, allow_nan=False) + '\n')
        self.child.stdin.flush()
        if not self.receive().get('ok'):
            raise RuntimeError('Missing journal acknowledgement.')

    def close(self):
        child = getattr(self, 'child', None)
        if child is not None:
            self.child = None
            child.stdin.close()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            finally:
                child.stdout.close()

    def __del__(self):
        self.close()


class Journal:
    def __init__(self, directory):
        self.path = os.path.realpath(os.path.join(directory, FILENAME))
        self.host = _hosts.get(self.path) or _Host(directory)
        _hosts[self.path] = self.host

    def close(self):
        self.host = None

    def operations(self):
        return {key: (fp, json.loads(receipt)) for key, (fp, receipt) in self.host.operations.items()}

    def put_operation(self, operation_id, fingerprint, receipt, at):
        self.put_operations({operation_id: (fingerprint, receipt)}, at)

    def put_operations(self, items, at):
        rows = [dict(operation_id=key, fingerprint=fp, receipt=json.dumps(receipt), updated_at=at)
                for key, (fp, receipt) in items.items()]
        self.host.commit(operations=rows)
        for row in rows:
            self.host.operations[row['operation_id']] = (row['fingerprint'], row['receipt'])

    def passes(self):
        return [json.loads(self.host.passes[i]) for i in sorted(self.host.passes)]

    def sync_passes(self, entries):
        encoded = {i: json.dumps(entry, sort_keys=True) for i, entry in enumerate(entries)}
        changed = [dict(seq=i, id=entries[i].get('id') or '', entry=text)
                   for i, text in encoded.items() if self.host.passes.get(i) != text]
        removed = list(self.host.passes.keys() - encoded.keys())
        if changed or removed:
            self.host.commit(passes=changed, removed=removed)
            self.host.passes = encoded
        return len(changed) + len(removed)
