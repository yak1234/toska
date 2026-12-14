"""Bridge move scoping: the companion opens one agent move (creative begin_move), runs several writing calls inside it, and
closes it (end_move), so a multi-pass paint is ONE Krita undo step. A fake fork document, no Krita."""
import os
import sys
import types
import unittest
import test_feature_guard as feature_tests

native = feature_tests.native
run = feature_tests.run
FILL = feature_tests.FILL
Feature = feature_tests.Feature
bridge_move = sys.modules.get('creative_test_package.bridge_move') or __import__('creative_test_package.bridge_move', fromlist=['x'])
stop_requested = native.module.stop_requested


class Counted(feature_tests.FeatureDocument):
    """A fork document that counts agent moves begun and ended (and can fail an end)."""
    def __init__(self, features=()):
        super().__init__(features); self.begun, self.ended, self.end_raises = [], 0, False
    def beginAgentMove(self, name):
        opened = super().beginAgentMove(name)
        if opened: self.begun.append(name)
        return opened
    def endAgentMove(self):
        self.ended += 1
        if self.end_raises: raise RuntimeError('the document was closed')
        return super().endAgentMove()


class Setup(feature_tests.Setup):
    FEATURES = (Feature('Sky', (0, 0, 4, 2)), Feature('Moon', (3, 0, 1, 1), protected=True), Feature('Tower', (0, 2, 1, 2), protected=True))

    def setUp(self):
        super().setUp()
        self.doc = self.h.doc = Counted(self.h.doc.feature_list)
        self.h._creative_session['document_id'] = native.module.document_id(self.doc)
        self.region_fill = self.h._region_fill
        self.addCleanup(bridge_move.forget)
        self.addCleanup(stop_requested.clear)

    def begin(self, name='Paint convertible'):
        return run(self.h, 'begin_move', {'name': name})

    def end(self):
        return run(self.h, 'end_move', {})


class ScopeTests(Setup, unittest.TestCase):
    def test_bridge_move_scoping_groups_multiple_ops_into_one_agent_move(self):
        begun = self.begin()
        self.assertEqual((begun['status'], begun['agent_move'], begun['move_open']), ('ok', True, True))
        first = run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        second = run(self.h, 'fill_region', dict(FILL, name='Finish', selection='Sky'), 'finish')
        self.assertEqual((first['status'], second['status']), ('ok', 'ok'), (first.get('error'), second.get('error')))
        self.assertTrue(self.doc.agentMoveOpen(), 'the calls joined the bridge move and left it open')
        ended = self.end()
        self.assertEqual((ended['status'], ended['closed'], ended['move_open']), ('ok', True, False))
        self.assertEqual((self.doc.begun, self.doc.ended, self.doc.agentMoveOpen()), (['Paint convertible'], 1, False))

    def test_without_a_bridge_move_each_call_is_its_own_move(self):
        run(self.h, 'fill_region', dict(FILL, name='A', selection='Sky'), 'a')
        run(self.h, 'fill_region', dict(FILL, name='B', selection='Sky'), 'b')
        self.assertEqual((len(self.doc.begun), self.doc.ended), (2, 2))

    def test_end_after_a_failed_op_still_closes_and_is_idempotent(self):
        self.begin()
        self.h._region_fill = lambda *args: (_ for _ in ()).throw(RuntimeError('accent pass failed'))
        failed = run(self.h, 'fill_region', dict(FILL, name='Accents', selection='Sky'), 'accents')
        self.assertEqual(failed['status'], 'partial')
        self.assertTrue(self.doc.agentMoveOpen(), 'a failing call does not end a move it did not begin')
        self.assertTrue(self.end()['closed'])
        again = self.end()
        self.assertEqual((again['status'], again['closed'], again['move_open']), ('ok', False, False))
        self.assertEqual((self.doc.ended, self.doc.agentMoveOpen()), (1, False))

    def test_the_scope_clears_even_when_end_agent_move_raises(self):
        self.begin()
        self.doc.end_raises = True
        ended = self.end()
        self.assertEqual((ended['status'], ended['closed']), ('ok', False))
        self.assertFalse(bridge_move.active())
        self.doc.end_raises = False; self.doc.move_open = False
        self.assertEqual(self.begin()['status'], 'ok', 'a new bridge move can begin')

    def test_begin_refuses_when_a_move_the_bridge_did_not_open_is_open(self):
        self.doc.move_held = self.doc.move_open = True
        refused = self.begin()
        self.assertEqual(refused['error_code'], 'agent_move_open')
        self.assertEqual((self.doc.begun, bridge_move.active()), ([], False))

    def test_a_stale_bridge_move_is_closed_before_the_next_begins(self):
        self.begin('Left over')
        again = self.begin('Paint convertible')
        self.assertEqual((again['status'], again['closed_stale']), ('ok', True))
        self.assertEqual((self.doc.begun, self.doc.ended), (['Left over', 'Paint convertible'], 1))
        self.assertTrue(self.end()['closed'])

    def test_end_closes_only_the_move_the_bridge_opened(self):
        self.begin()
        self.doc.move_open, self.doc.move_ids = True, self.doc.move_ids + 1     # Krita ended it; someone else opened another
        ended = self.end()
        self.assertEqual((ended['status'], ended['closed']), ('ok', False))
        self.assertEqual((self.doc.ended, self.doc.agentMoveOpen(), bridge_move.active()), (0, True, False))

    def test_stock_krita_has_no_moves_and_both_actions_are_no_ops(self):
        stock = feature_tests.region_tests.Document()
        self.h.doc = stock; self.h._creative_session['document_id'] = native.module.document_id(stock)
        begun = self.begin()
        self.assertEqual((begun['status'], begun['agent_move'], begun['move_open']), ('ok', False, False))
        ended = self.end()
        self.assertEqual((ended['status'], ended['closed'], ended['agent_move']), ('ok', False, False))

    def test_a_stopped_run_cannot_begin_a_move(self):
        stop_requested.set()
        refused = self.begin()
        self.assertEqual((refused['status'], refused['error_code']), ('stopped', 'stopped_by_artist'))
        self.assertEqual(self.doc.begun, [])

    def test_ending_the_session_closes_the_bridge_move(self):
        self.begin()
        self.assertEqual(run(self.h, 'end', {})['status'], 'ok')
        self.assertEqual((self.doc.ended, self.doc.agentMoveOpen(), bridge_move.active()), (1, False, False))


class CleanupTests(Setup, unittest.TestCase):
    """Stop, a lost companion, an artist's Undo or a long silence: the bridge's move is closed at the next idle tick."""
    def test_stop_releases_the_move_and_the_tick_closes_it(self):
        self.begin()
        bridge_move.release('stopped by the artist')
        self.assertTrue(self.doc.agentMoveOpen(), 'released, not closed mid-command')
        bridge_move.tick()
        self.assertEqual((self.doc.ended, self.doc.agentMoveOpen(), bridge_move.active()), (1, False, False))
        late = self.end()                                  # the companion's finally arrives after
        self.assertEqual((late['status'], late['closed'], late['closed_earlier']), ('ok', False, 'stopped by the artist'))
        self.assertNotIn('closed_earlier', self.end())

    def test_an_idle_bridge_move_closes_after_the_deadline(self):
        self.begin()
        bridge_move.touch(1000.0)
        bridge_move.tick(1000.0 + bridge_move.IDLE_SECONDS - 1)
        self.assertTrue(self.doc.agentMoveOpen())
        bridge_move.tick(1000.0 + bridge_move.IDLE_SECONDS + 1)
        self.assertEqual((self.doc.ended, self.doc.agentMoveOpen()), (1, False))

    def test_krita_ending_a_pass_releases_the_move(self):
        self.begin()
        with self.assertRaises(RuntimeError):
            self.h._creative_ended_by_krita(self.doc, self.h._creative_session, {}, None, False, [], (0, 0), 0, 'document_closed')
        bridge_move.tick()
        self.assertEqual((self.doc.ended, bridge_move.active()), (1, False))

    def test_a_tick_without_a_move_does_nothing(self):
        bridge_move.tick(); bridge_move.release('x'); bridge_move.tick()
        self.assertEqual(self.doc.ended, 0)


class CheckpointTests(Setup, unittest.TestCase):
    """Krita lands an open move when the document is saved: no checkpoint saves inside the bridge's move."""
    def setUp(self):
        super().setUp()
        self.h._creative_checkpoint = types.MethodType(native.module.CreativeTools._creative_checkpoint, self.h)
        self.h._creative_session.update(checkpoint=0, saved_once=False, unsaved_operations=0)
        self.saves, self.doc.splits = [], 0
        def save(params):
            if self.doc.agentMoveOpen(): self.doc.splits += 1     # the save auto-closes the move: its work so far is a step
            self.saves.append(params['path']); return {'status': 'ok'}
        self.h.cmd_save_native = save

    def test_a_due_checkpoint_waits_for_the_move_and_saves_after_it(self):
        self.begin()
        first = run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')    # the first save is due
        self.assertEqual((first['status'], first['checkpoint_deferred'], first['unsaved_operations']), ('ok', True, 1), first.get('error'))
        self.assertIn('checkpoint_held', first)
        self.h._creative_session['last_saved_at'] = 0                                            # the timed save is due too
        run(self.h, 'fill_region', dict(FILL, name='Finish', selection='Sky'), 'finish')
        self.assertEqual(run(self.h, 'checkpoint', {})['checkpoint_deferred'], True, 'an asked-for checkpoint waits too')
        self.assertEqual((self.saves, self.doc.splits), ([], 0))
        ended = self.end()
        self.assertEqual((ended['closed'], self.doc.splits, len(self.saves)), (True, 0, 1), 'one step, saved after it closed')
        self.assertIn('checkpoint', ended)
        session = self.h._creative_session
        self.assertEqual((session['unsaved_operations'], session.get('save_after_move')), (0, None))
        self.assertEqual((self.doc.begun, self.doc.ended), (['Paint convertible'], 1))

    def test_a_failed_save_at_end_move_is_reported_and_the_next_action_saves(self):
        self.begin()
        run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        self.h.cmd_save_native = lambda params: {'error': 'disk full'}
        ended = self.end()
        self.assertEqual((ended['status'], ended['closed']), ('ok', True))
        self.assertIn('disk full', ended['checkpoint_error'])
        self.h.cmd_save_native = lambda params: self.saves.append(params['path']) or {'status': 'ok'}
        painting = os.path.join(self.h._creative_session['output'], 'painting.kra')      # the temporary study folder
        open(painting, 'wb').close()
        self.h._creative_session.update(saved_once=True, painting_path=painting, last_saved_at=10 ** 9)   # not due by time
        native.module.time.monotonic, monotonic = (lambda: 10 ** 9 + 1), native.module.time.monotonic
        try:
            after = run(self.h, 'fill_region', dict(FILL, name='Next', selection='Sky'), 'next')
        finally:
            native.module.time.monotonic = monotonic
        self.assertEqual((len(self.saves), after.get('checkpoint_deferred')), (1, None), 'saved because the move held it back')

    def test_end_move_keeps_the_save_pending_while_another_move_is_open(self):
        self.begin()
        run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        self.assertTrue(self.h._creative_session['save_after_move'])
        bridge_move.forget()                                 # the bridge no longer owns the move; another one is open
        self.assertTrue(self.doc.agentMoveOpen())
        ended = self.end()
        self.assertFalse(ended['closed'])
        self.assertEqual((self.saves, self.doc.splits), ([], 0), 'no save inside a move that is not the bridge\'s')
        self.assertNotIn('checkpoint', ended)
        self.assertTrue(self.h._creative_session['save_after_move'], 'still pending')
        self.doc.endAgentMove()
        self.assertEqual(self.end()['closed'], False)
        self.assertEqual(len(self.saves), 1, 'saved once no move is open')

    def test_a_stopped_move_saves_at_the_next_action(self):
        self.begin()
        run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        bridge_move.release('stopped by the artist'); bridge_move.tick()
        self.assertTrue(self.h._creative_session['save_after_move'])
        run(self.h, 'fill_region', dict(FILL, name='Next', selection='Sky'), 'next')
        self.assertEqual((len(self.saves), self.doc.splits), (1, 0))


class SplitTests(Setup, unittest.TestCase):
    """What splits the move between calls (Krita's 120 s idle limit, an undo) is reported by end_move."""
    def test_a_gap_past_kritas_idle_limit_is_reported(self):
        self.begin()
        run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        bridge_move._scope['worked'] -= bridge_move.KRITA_IDLE_SECONDS + 5
        run(self.h, 'fill_region', dict(FILL, name='Finish', selection='Sky'), 'finish')
        ended = self.end()
        self.assertTrue(ended['closed'])
        self.assertEqual(len(ended['split']), 1); self.assertIn('120 s', ended['split'][0])

    def test_back_to_back_calls_are_not_split(self):
        self.begin()
        run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        run(self.h, 'fill_region', dict(FILL, name='Finish', selection='Sky'), 'finish')
        self.assertNotIn('split', self.end())

    def test_an_undo_between_calls_is_reported(self):
        self.doc.undo_index = 5
        self.doc.undoIndex = lambda: self.doc.undo_index
        self.begin()
        run(self.h, 'fill_region', dict(FILL, name='Coarse', selection='Sky'), 'coarse')
        self.doc.undo_index = 4                                     # the artist pressed Undo
        run(self.h, 'fill_region', dict(FILL, name='Finish', selection='Sky'), 'finish')
        self.assertIn('undo', self.end()['split'][0])


class FeatureReportTests(Setup, unittest.TestCase):
    """Inside the bridge's move Krita's move record is cumulative: each call reports only what its own writes were kept
    out of (new names in the record, and the last write's names), never an earlier pass's."""
    def fill(self, name, *kept):
        def write(*args):
            if kept: self.doc.keep_out(*kept)
            else: self.doc.kept = []                     # a write that was kept out of nothing
            return self.region_fill(*args)
        self.h._region_fill = write
        return run(self.h, 'fill_region', dict(FILL, name=name, selection='Sky'), name)

    def test_each_call_reports_its_own_kept_out(self):
        self.begin()
        self.assertEqual(self.fill('coarse', 'Moon')['kept_out'], ['Moon'])
        self.assertEqual(self.fill('finish', 'Tower')['kept_out'], ['Tower'], 'not Moon from the coarse pass')
        self.assertNotIn('kept_out', self.fill('accents'))
        self.assertEqual(self.fill('again', 'Moon')['kept_out'], ['Moon'], 'a name kept out again is reported again')
        self.end()

    def test_an_earlier_write_of_the_call_is_reported_too(self):
        self.begin()
        self.fill('coarse', 'Tower')
        def two_writes(*args):
            self.doc.keep_out('Moon'); self.doc.kept = []      # the first write kept out of Moon, the last of nothing
            return self.region_fill(*args)
        self.h._region_fill = two_writes
        self.assertEqual(run(self.h, 'fill_region', dict(FILL, name='finish', selection='Sky'), 'finish')['kept_out'], ['Moon'])
        self.end()

    def test_every_call_is_still_agent_work(self):
        self.begin()
        self.fill('coarse'); self.fill('finish')
        self.assertEqual(self.doc.agent_calls, [True, False, True, False])


if __name__ == '__main__':
    unittest.main()
