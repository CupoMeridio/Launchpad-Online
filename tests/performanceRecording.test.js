/**
 * Recording a performance: what is written down (performanceRecorder.js), and
 * the live test of the Studio that uses it (creator/performanceRecording.js).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

installBrowserStubs();
// The Studio also fills <select> elements, which the generic stubs lack.
const getStubElement = globalThis.document.getElementById;
globalThis.document.getElementById = (id) => {
    const element = getStubElement(id);
    element.options ??= [];
    return element;
};

const { cutPerformance } = await import('../js/performanceModel.js');
const { PerformanceRecorder } = await import('../js/performanceRecorder.js');
const { creatorSession } = await import('../js/projectCreatorState.js');
const { createDraft, createProjectPage, buildProjectExport } = await import('../js/projectCreatorModel.js');
const { initializeProjectCreator, openCreator } = await import('../js/creator/index.js');
const { triggerPad, releasePad, changeSoundSet, claimSideButtonPress, getPadStepCursor, setPadSource } = await import('../js/interaction.js');
const { closeTutorial, initTutorial, isTutorialOpen } = await import('../js/tutorial.js');
const { audioEngine } = await import('../js/audio.js');

function mockTime(t) {
    let time = 5000;
    t.mock.method(performance, 'now', () => time);
    return ms => { time += ms; };
}

test('presses, holds and pages are timed from the first press', t => {
    const advance = mockTime(t);
    const recorder = new PerformanceRecorder();
    recorder.changePage(2);
    recorder.changePage(1);
    advance(900);
    assert.equal(recorder.hasStarted(), false);
    recorder.press(5);
    advance(100);
    recorder.press(6);
    advance(50);
    recorder.release(5);
    recorder.release(9); // not pressed
    recorder.press(6); // again, without a release
    advance(30);
    recorder.changePage(0);
    advance(20);
    recorder.press(7);
    recorder.release(7); // at once
    advance(200);
    recorder.changePage(3); // nothing is played there
    assert.deepEqual(recorder.finish(), [
        { time: 0, page: 1 },
        { time: 0, pad: 5, hold: 150 },
        { time: 100, pad: 6, hold: 50 },
        { time: 150, pad: 6, hold: 250 },
        { time: 180, page: 0 },
        { time: 200, pad: 7, hold: 1 }
    ]);
});

test('a recording goes on from a point of an earlier one, in the place of its next press', t => {
    const advance = mockTime(t);
    const events = [{ time: 0, pad: 1 }, { time: 400, page: 1 }, { time: 500, pad: 2, hold: 900 }, { time: 1000, pad: 3 }, { time: 1500, page: 0 }];
    assert.deepEqual(cutPerformance(events, 450), { kept: events.slice(0, 2), page: 1, time: 500 });
    assert.deepEqual(cutPerformance(events, 1000), { kept: events.slice(0, 3), page: 1, time: 1000 });
    assert.deepEqual(cutPerformance(events, 2000), { kept: events, page: 0, time: 2000 });

    const recorder = new PerformanceRecorder(cutPerformance(events, 600));
    advance(5000);
    assert.equal(recorder.getTime(), 1000);
    recorder.press(4);
    advance(70);
    assert.deepEqual(recorder.finish(), [...events.slice(0, 3), { time: 1000, pad: 4, hold: 70 }]);
    assert.deepEqual(new PerformanceRecorder(cutPerformance(events, 600)).finish(), [], 'nothing played');
});

test('without a press there is nothing to keep', () => {
    const recorder = new PerformanceRecorder();
    recorder.changePage(1);
    assert.deepEqual(recorder.finish(), []);
});

// ----------------------------------------------------------------------------
// In the Studio
// ----------------------------------------------------------------------------

initializeProjectCreator();
initTutorial();
const click = id => globalThis.document.getElementById(id).dispatch('click', {});

/** Opens a draft of two pages in the live test: pad 0 has two lights, pad 1 one; page 2 has pad 0. */
function openLiveTest(t) {
    const pages = [createProjectPage(1), createProjectPage(2)];
    const light = name => ({ ...pages[0].padSteps[0][0], light: name });
    pages[0].padSteps[0] = [light('pulse_red'), light('pulse_green')];
    pages[0].padSteps[1] = [light('pulse_red')];
    pages[1].padSteps[0] = [light('pulse_red')];
    openCreator();
    creatorSession.open(createDraft('Song', pages));
    creatorSession.setStudioSubMode('live');
    t.after(() => { creatorSession.close(); setPadSource(null); });
}

const play = (pad, advance, hold = 40) => { triggerPad(pad); advance(hold); releasePad(pad); };

test('the live test records what is played and saves it in the project', async t => {
    const advance = mockTime(t);
    openLiveTest(t);
    changeSoundSet(1);
    play(0, advance);
    changeSoundSet(0);
    triggerPad(0); // leaves the pad on its second step
    releasePad(0);
    changeSoundSet(1);

    await click('studio-record');
    assert.equal(creatorSession.getActivePageIndex(), 0, 'from the first page');
    assert.equal(getPadStepCursor('0:0'), 0, 'every pad on its first step');
    advance(3000);
    play(0, advance);
    play(20, advance); // an empty pad
    changeSoundSet(1);
    advance(10);
    play(0, advance);
    assert.equal(creatorSession.isDirty(), false);
    click('studio-record');

    const expected = [{ time: 0, pad: 0, hold: 40 }, { time: 80, page: 1 }, { time: 90, pad: 0, hold: 40 }];
    assert.deepEqual(creatorSession.getDraft().performance, expected);
    assert.equal(creatorSession.isDirty(), true);
    assert.deepEqual(buildProjectExport(creatorSession.getDraft()).project.performance, expected);

    triggerPad(0);
    assert.deepEqual(creatorSession.getDraft().performance, expected, 'no longer recording');
    releasePad(0);
});

test('leaving the live test keeps what was played; without presses the project stays as it was', async t => {
    const advance = mockTime(t);
    openLiveTest(t);
    await click('studio-record');
    play(1, advance);
    click('studio-mode-edit');
    assert.equal(creatorSession.getDraft().performance.length, 1);

    creatorSession.setPerformance([]);
    creatorSession.markSaved();
    click('studio-mode-live');
    await click('studio-record');
    click('studio-record');
    assert.equal(creatorSession.isDirty(), false);
});

test('while recording, "stop all" ends it and "restart sequences" is refused', async t => {
    const advance = mockTime(t);
    openLiveTest(t);
    assert.equal(claimSideButtonPress(7, -1), false);
    await click('studio-record');
    play(0, advance);
    assert.equal(claimSideButtonPress(7, -1), true);
    assert.equal(claimSideButtonPress(4, -1), false, 'it also does its own function');
    assert.equal(creatorSession.getDraft().performance.length, 1);
    assert.equal(claimSideButtonPress(7, -1), false);
});

test('the recording is played back in the Studio with the controls of the tutorial', t => {
    let time = 0;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(performance, 'now', () => time);
    const advance = ms => { for (let i = 0; i < ms; i += 10) { time += 10; t.mock.timers.tick(10); } };
    const isHidden = id => globalThis.document.getElementById(id).hidden;
    openLiveTest(t);
    assert.equal(isHidden('studio-performance-play'), true);
    creatorSession.setPerformance([{ time: 0, pad: 0 }, { time: 300, page: 1 }, { time: 500, pad: 0 }]);
    assert.equal(isHidden('studio-performance-play'), false);

    click('studio-performance-play');
    assert.equal(isHidden('studio-live-toolbar'), true, 'its controls take the place of the toolbar');
    assert.equal(isHidden('tutorial-bar'), false);
    advance(850); // 800 ms of lead-in
    assert.equal(getPadStepCursor('0:0'), 1, 'the pad was played');
    advance(300);
    assert.equal(creatorSession.getActivePageIndex(), 1);
    assert.equal(isHidden('studio-live-toolbar'), true, 'also after a change of page');
    closeTutorial();
    assert.equal(isHidden('studio-live-toolbar'), false);

    click('studio-performance-play');
    click('studio-mode-edit');
    assert.equal(isTutorialOpen(), false, 'leaving the live test closes it');
    assert.equal(isHidden('studio-live-toolbar'), true);
});

/** Answers the question on screen, and lets what waited for it run. */
async function answer(id) {
    click(id);
    await new Promise(resolve => { setImmediate(resolve); });
}

test('from the playback, the song is recorded again from there on', async t => {
    const advance = mockTime(t);
    openLiveTest(t);
    const events = [{ time: 0, pad: 0 }, { time: 300, page: 1 }, { time: 500, pad: 0 }, { time: 900, pad: 0 }];
    creatorSession.setPerformance(events);
    const seekBar = globalThis.document.getElementById('tutorial-seek');
    const resumeFrom = time => {
        click('studio-performance-play');
        seekBar.dispatch('input', { target: { value: String(time) } });
        click('tutorial-record');
    };

    resumeFrom(400);
    await answer('confirm-dialog-cancel');
    assert.equal(isTutorialOpen(), true, 'still there, to choose another point');
    closeTutorial();

    resumeFrom(400);
    await answer('confirm-dialog-confirm');
    assert.equal(isTutorialOpen(), false);
    assert.equal(creatorSession.getActivePageIndex(), 1);
    assert.equal(getPadStepCursor('0:0'), 1, 'pad 0 of the first page was pressed once');
    changeSoundSet(0);
    play(1, advance);
    click('studio-record');
    assert.deepEqual(creatorSession.getDraft().performance,
        [{ time: 0, pad: 0 }, { time: 300, page: 0 }, { time: 500, pad: 1, hold: 40 }]);
});

test('a new recording starts from the first page, also when the earlier one did not', async t => {
    const advance = mockTime(t);
    openLiveTest(t);
    creatorSession.setPerformance([{ time: 0, page: 1 }, { time: 0, pad: 0 }]);
    click('studio-record');
    await answer('confirm-dialog-confirm');
    assert.equal(creatorSession.getActivePageIndex(), 0);
    play(1, advance);
    click('studio-record');
    assert.deepEqual(creatorSession.getDraft().performance, [{ time: 0, pad: 1, hold: 40 }]);
});

test('an import that ends meanwhile drops the recording and closes the playback', async t => {
    const advance = mockTime(t);
    openLiveTest(t);
    const importProject = () => creatorSession.open(createDraft('Other', [createProjectPage(1)]));
    await click('studio-record');
    play(0, advance);
    importProject();
    click('studio-mode-live');
    click('studio-mode-edit');
    assert.deepEqual(creatorSession.getDraft().performance, []);

    creatorSession.setPerformance([{ time: 0, pad: 0 }]);
    click('studio-mode-live');
    click('studio-performance-play');
    assert.equal(isTutorialOpen(), true);
    importProject();
    assert.equal(isTutorialOpen(), false);
});

test('removing a page asks first if the performance is played on it', async t => {
    openLiveTest(t);
    creatorSession.setStudioSubMode('edit');
    creatorSession.setPerformance([{ time: 0, page: 1 }, { time: 0, pad: 0 }]);
    changeSoundSet(1);
    click('creator-remove-page');
    await answer('confirm-dialog-cancel');
    assert.equal(creatorSession.getDraft().pages.length, 2);
    changeSoundSet(0); // nothing is played on this one
    click('creator-remove-page');
    assert.equal(creatorSession.getDraft().pages.length, 1);
    assert.deepEqual(creatorSession.getDraft().performance, [{ time: 0, page: 0 }, { time: 0, pad: 0 }]);
});

test('in the live test the sounds go on across a change of page, in the editor they stop', t => {
    openLiveTest(t);
    const stopped = t.mock.method(audioEngine, 'stopSoundsWithPrefix', () => {});
    changeSoundSet(1);
    assert.equal(stopped.mock.callCount(), 0);
    creatorSession.setStudioSubMode('edit');
    stopped.mock.resetCalls();
    changeSoundSet(0);
    assert.equal(stopped.mock.callCount(), 1);
});
