# SPDX-License-Identifier: GPL-3.0-or-later
"""Visibility comparisons over accepted journal contributions. No ownership from image bounds."""
import hashlib


def remember_layers(host, doc, session, stage, passes, element, foundation):
    live = [p for p in passes if not any(p.get(k) for k in ('rejected', 'merged_into', 'tidied')) and p.get('layer_id')]
    if not live:
        return {}
    for entry in live:
        if foundation:
            entry['foundation'] = True
        elif element:
            entry['element'] = element
    layers = list(dict.fromkeys(p['layer_id'] for p in live))
    groups = list(dict.fromkeys(p['group_id'] for p in live if p.get('group_id')))
    if element:
        for identifier in groups:
            try:
                group = host._creative_node(doc, identifier)
            except ValueError:
                continue
            label = 'Creative Agent · ' + stage
            if (group.type() == 'grouplayer' and not group.locked() and group.name() in (label, label + ' (continued)')
                    and all(child.uniqueId().toString() in layers for child in group.childNodes())):
                group.setName('Creative Agent · ' + element + (' (continued)' if group.name() != label else ''))
                session['unsaved_operations'] = session.get('unsaved_operations', 0) + 1
    host._creative_store_passes(session)
    return {'layer_ids': layers, 'group_ids': groups}


def comparisons(passes):
    """Compute membership from the journal on every request. No client-provided layer IDs."""
    active = [p for p in passes if p.get('layer_id') and p.get('kind') != 'guide'
              and not any(p.get(k) for k in ('rejected', 'merged_into', 'tidied'))]
    groups = {}
    start = next((i for i, p in enumerate(active) if p.get('foundation')), None)
    if start is not None:
        later = [p for p in active[start + 1:] if p.get('stage_id') != active[start]['stage_id']]
        if later:
            groups['compare:foundation'] = ('Changes after foundation', later)
    for entry in active:
        name = entry.get('element')
        if name:
            key = 'compare:' + hashlib.sha256(' '.join(name.casefold().split()).encode()).hexdigest()
            groups.setdefault(key, ('Element · ' + name, []))[1].append(entry)
    return groups


def comparison_rows(passes):
    pending = next((p['hidden_for'] for p in passes if p.get('hidden_for')), None)
    for key, (title, entries) in comparisons(passes).items():
        if pending and pending != key:
            continue
        yield {'id': key, 'title': title, 'kind': 'comparison', 'visible': not pending,
               'before_path': '', 'after_path': '', 'review_actions': ['visibility'],
               'warning': 'Show the previously visible layers again.' if pending else
                          'Uncheck to hide this work temporarily. The painted foundation and artist layers remain.'}


def comparison_targets(host, session, key, show):
    passes = session['passes']
    group = comparisons(passes).get(key)
    if not group:
        raise ValueError('This comparison is no longer available.')
    pending = [p for p in passes if p.get('hidden_for')]
    if show:
        if not pending or any(p['hidden_for'] != key or p not in group[1] for p in pending):
            raise ValueError('The comparison has changed. Refresh the review list.')
        return pending
    if pending:
        raise ValueError('Restore the previous comparison first.')
    entries = group[1]
    ids = {p['layer_id'] for p in entries}
    selected = {p['id'] for p in entries}
    if any(p.get('source_layer_id') in ids or (p.get('layer_id') in ids and p['id'] not in selected)
           for p in passes if not p.get('merged_into') and not p.get('tidied') and not p.get('rejected')):
        raise ValueError('Other moves share these layers. Review them in Layers.')
    origins = {}
    for entry in entries:
        origins.setdefault(entry['layer_id'], entry)
    if any(not host._creative_new_contribution(p) or p.get('continuation_of') or p.get('clip') or
           p['layer_id'] not in session['layers'] for p in origins.values()):
        raise ValueError('This comparison requires independent agent layers. Review them in Layers.')
    latest = {p['layer_id']: p for p in passes if p.get('layer_id')}
    visible = [p for lid, p in origins.items() if latest[lid]['after']['visible']]
    if not visible:
        raise ValueError('These layers are already hidden.')
    return visible


def painted_layers(host, doc, session, stage):
    """Only new paint layers from this move. The journal supplies ownership, Krita supplies live geometry."""
    origins = {}
    for entry in session.get('passes', []):
        if entry.get('layer_id') and not any(entry.get(k) for k in ('rejected', 'merged_into', 'tidied')):
            origins.setdefault(entry['layer_id'], entry)
    result = []
    for node, _ in host._creative_nodes(doc):
        key = node.uniqueId().toString()
        entry = origins.get(key)
        if not entry or entry.get('stage_id') != stage or not host._creative_new_contribution(entry):
            continue
        if node.type() != 'paintlayer' or not node.visible() or entry['kind'] == 'guide':
            continue
        rect = node.bounds()
        x, y = max(0, rect.x()), max(0, rect.y())
        w = min(doc.width(), rect.x() + rect.width()) - x
        h = min(doc.height(), rect.y() + rect.height()) - y
        if w > 0 and h > 0:
            result.append(dict(layer_id=key, group_id=entry.get('group_id'), title=entry.get('title') or '',
                               bounds=[x, y, w, h]))
    return result
