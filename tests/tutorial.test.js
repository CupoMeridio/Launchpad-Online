/**
 * The tutorial: the recorded performance of a project (performanceModel.js), its
 * player in time (performancePlayer.js) and the controls on screen (tutorial.js).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createElement } from './helpers/browserStubs.js';

const { launchpad } = installBrowserStubs();

const { buildPerformanceTimeline, buildPressCues, removePerformancePage, normalizePerformance, PERFORMANCE_TAIL_MS } = await import('../js/performanceModel.js');
const { PerformancePlayer } = await import('../js/performancePlayer.js');
const { PerformancePractice, buildPracticeSteps } = await import('../js/performancePractice.js');
const { validateProject } = await import('../js/projectValidator.js');
const { normalizeProjectData } = await import('../js/projectModel.js');
const { buildDraftFromProject, buildProjectExport } = await import('../js/projectCreatorModel.js');
const { commitProject, setCurrentPage, getCurrentPage, resetProjectState } = await import('../js/projectState.js');
const { audioEngine } = await import('../js/audio.js');
const { handleTopRowPress, TOP_ROW } = await import('../js/topRowControls.js');
const { triggerPad, releasePad } = await import('../js/interaction.js');
const tutorial = await import('../js/tutorial.js');

/** Page 1: pad 5 twice, pad 6; page 2: pad 7; page 1 again: pad 5. */
const SONG = [
    { time: 100, pad: 5 },
    { time: 200, pad: 5, hold: 50 },
    { time: 300, pad: 6 },
    { time: 1000, page: 1 },
    { time: 1100, pad: 7 },
    { time: 2000, page: 0 },
    { time: 2100, pad: 5 }
];

/** Time moved by hand, in steps of 10 ms. Starts from 0. */
function mockTime(t) {
    let time = 0;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(performance, 'now', () => time);
    return {
        now: () => time,
        advance: ms => { for (let i = 0; i < ms; i += 10) { time += 10; t.mock.timers.tick(10); } }
    };
}

function createPlayer(t, leadIn = 0) {
    const clock = mockTime(t);
    const log = [];
    const player = new PerformancePlayer(buildPerformanceTimeline(SONG), {
        onPage: page => log.push(`${clock.now()} page ${page}`),
        onPress: ({ pad, page, presses }) => log.push(`${clock.now()} press ${page}:${pad} #${presses}`),
        onRelease: pad => log.push(`${clock.now()} release ${pad}`),
        onJump() {},
        onChange() {}
    }, leadIn);
    player.goToSection(0);
    return { player, clock, log, presses: () => log.filter(line => line.includes('press')) };
}

test('a timeline has one section for each stay on a page, and counts the presses of each pad', () => {
    const { actions, sections, duration } = buildPerformanceTimeline(SONG);
    assert.deepEqual(sections, [
        { page: 0, start: 0, end: 1000, visit: 1 },
        { page: 1, start: 1000, end: 2000, visit: 1 },
        { page: 0, start: 2000, end: duration, visit: 2 }
    ]);
    assert.equal(duration, 2250 + PERFORMANCE_TAIL_MS);
    assert.deepEqual(actions.filter(({ type }) => type === 'press').map(({ pad, presses }) => [pad, presses]), [[5, 0], [5, 1], [6, 0], [7, 0], [5, 2]]);
    assert.deepEqual(actions.filter(({ type, pad }) => type === 'release' && pad === 5).map(({ time }) => time), [200, 250, 2250], 'released before it is pressed again');
});

test('the player runs every action at its time, and ends', t => {
    const { player, clock, log, presses } = createPlayer(t);
    player.play();
    clock.advance(10000);
    assert.deepEqual(presses(), ['100 press 0:5 #0', '200 press 0:5 #1', '300 press 0:6 #0', '1100 press 1:7 #0', '2100 press 0:5 #2']);
    assert.ok(log.indexOf('200 release 5') < log.indexOf('200 press 0:5 #1'));
    assert.ok(log.includes('1000 page 1'));
    assert.equal(player.running, false);

    player.play();
    assert.equal(player.getPosition(), 0, 'played again from the beginning');
});

test('pausing releases the pads, and playing goes on from there', t => {
    const { player, clock, log, presses } = createPlayer(t);
    player.play();
    clock.advance(150);
    player.pause();
    assert.equal(log.at(-1), '150 release 5');
    clock.advance(5000);
    assert.equal(player.getPosition(), 150);
    player.play();
    clock.advance(50);
    assert.equal(presses().at(-1), '5200 press 0:5 #1');
});

test('half the speed doubles the waits, also when changed while playing', t => {
    const { player, clock, presses } = createPlayer(t);
    player.play();
    clock.advance(100);
    player.setSpeed(0.5);
    clock.advance(400);
    assert.deepEqual(presses(), ['100 press 0:5 #0', '300 press 0:5 #1', '500 press 0:6 #0']);
});

test('a section can be chosen and repeated; the pads keep the step they have in the song', t => {
    const { player, clock, log, presses } = createPlayer(t);
    player.goToSection(2);
    assert.equal(log.at(-1), '0 page 0');
    assert.equal(player.running, false, 'choosing it does not start it');
    player.play();
    clock.advance(100);
    assert.deepEqual(presses(), ['100 press 0:5 #2']);

    player.goToSection(1);
    player.setRepeatSection(true);
    clock.advance(2200);
    assert.deepEqual(presses().slice(1), ['200 press 1:7 #0', '1200 press 1:7 #0', '2200 press 1:7 #0']);
    player.setRepeatSection(false);
    clock.advance(1000);
    assert.equal(presses().at(-1), '3200 press 0:5 #2', 'then the song goes on');
});

test('it can move to any moment, playing or not', t => {
    const { player, clock, log, presses } = createPlayer(t);
    player.play();
    clock.advance(110);
    player.seek(1050);
    assert.deepEqual(log.slice(-2), ['110 release 5', '110 page 1']);
    assert.equal(player.sectionIndex, 1);
    clock.advance(50);
    assert.equal(presses().at(-1), '160 press 1:7 #0', 'what comes before is skipped');

    player.pause();
    player.seek(150);
    clock.advance(1000);
    assert.equal(player.getPosition(), 150, 'paused, it waits there');
    player.play();
    clock.advance(50);
    assert.equal(presses().at(-1), '1210 press 0:5 #1', 'the pad has the step it has in the song');

    player.seek(player.timeline.duration);
    assert.equal(player.running, false, 'at the end it stops');
});

test('a start leaves the time to see the first press coming', t => {
    const { player, clock, presses } = createPlayer(t, 800);
    assert.equal(player.getPosition(), -700);
    player.play();
    clock.advance(800);
    assert.deepEqual(presses(), ['800 press 0:5 #0']);
    player.goToSection(1);
    assert.equal(player.getPosition(), 300);
    clock.advance(800);
    assert.equal(presses().at(-1), '1600 press 1:7 #0');
});

test('each cue fills up to its press, and makes room for the next press of the same pad', () => {
    const cues = buildPressCues(buildPerformanceTimeline([
        { time: 1000, pad: 1 }, { time: 1300, pad: 1 }, { time: 3000, pad: 1, hold: 500 }, { time: 4000, page: 1 }
    ]));
    assert.deepEqual(cues, [
        { pad: 1, from: 200, time: 1000, end: 1100 },
        { pad: 1, from: 1100, time: 1300, end: 1450 },
        { pad: 1, from: 2200, time: 3000, end: 3500 },
        { page: 1, from: 3200, time: 4000, end: 4150 }
    ]);
});

test('removing a page removes what was played on it, with its time', () => {
    assert.deepEqual(removePerformancePage(normalizePerformance(SONG), 1), [
        { time: 100, pad: 5 }, { time: 200, pad: 5, hold: 50 }, { time: 300, pad: 6 },
        { time: 1000, page: 0 }, { time: 1100, pad: 5 }
    ]);
    assert.deepEqual(removePerformancePage(normalizePerformance(SONG), 0), [{ time: 0, page: 0 }, { time: 100, pad: 7 }]);
    assert.deepEqual(removePerformancePage([{ time: 0, pad: 1 }], 0), []);
});

const emptyPads = () => Array.from({ length: 64 }, () => []);
function createProject(performance = SONG) {
    const pads = steps => { const list = emptyPads(); Object.entries(steps).forEach(([pad, sounds]) => { list[pad] = sounds; }); return list; };
    return {
        id: 'song', name: 'Song', performance,
        pages: [{ name: 'Page 1', sounds: pads({ 5: ['a.wav', 'b.wav'], 6: ['c.wav'] }) }, { name: 'Page 2', sounds: pads({ 7: ['d.wav'] }) }]
    };
}

test('every wrong event is reported', () => {
    assert.equal(validateProject(createProject()).isValid, true);
    const errors = event => validateProject(createProject([event])).errors.join();
    assert.match(errors({ time: -1, pad: 0 }), /Performance, Event 1: "time"/);
    assert.match(errors({ time: 0, pad: 64 }), /"pad" must be between 0 and 63/);
    assert.match(errors({ time: 0, page: 2 }), /"page" must be between 0 and 1/);
    assert.match(errors({ time: 0, page: 0, pad: 0 }), /either/);
    assert.match(errors({ time: 0, pad: 0, hold: 0 }), /"hold"/);
    assert.match(errors(null), /object/);
    assert.equal(validateProject(createProject(Array(50).fill({}))).errors.length, 50);
});

test('the Studio keeps the performance of a project it opens and exports', () => {
    const draft = buildDraftFromProject(createProject());
    assert.deepEqual(draft.performance, SONG);
    assert.deepEqual(buildProjectExport(draft).project.performance, SONG);
});

// ----------------------------------------------------------------------------
// On screen
// ----------------------------------------------------------------------------

/** Loads the song with fake buffers, on mocked timers, and records what sounds. */
function openSong(t, project = createProject()) {
    const { advance } = mockTime(t);
    const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
    globalThis.requestAnimationFrame = callback => setTimeout(callback, 10);
    globalThis.cancelAnimationFrame = clearTimeout;
    const controls = ['tutorial-mode', 'tutorial-open', 'tutorial-bar', 'tutorial-play', 'tutorial-section', 'tutorial-seek', 'tutorial-speed', 'tutorial-repeat', 'tutorial-clock', 'tutorial-close'];
    controls.forEach(id => registerById(id));
    byId('tutorial-bar').hidden = true; // as in index.html
    tutorial.initTutorial();
    const played = [];
    const { playBuffer, stopAllSounds } = audioEngine;
    let stops = 0;
    audioEngine.playBuffer = buffer => { played.push(buffer.url); return 1; };
    audioEngine.stopAllSounds = () => { stops += 1; };
    t.after(() => {
        tutorial.closeTutorial();
        Object.assign(audioEngine, { playBuffer, stopAllSounds });
        Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
    });

    const runtime = normalizeProjectData(project);
    runtime.pages.flat(2).forEach(step => { step.buffer = { url: step.soundUrl }; });
    resetProjectState();
    commitProject(runtime);
    setCurrentPage(0);
    tutorial.syncTutorialButton();
    return { played, stops: () => stops, advance };
}

const { document } = globalThis;
const getById = document.getElementById;
const extra = new Map();
document.getElementById = id => extra.get(id) ?? getById.call(document, id);
function registerById(id) { extra.set(id, createElement('div', { id })); }
const byId = id => document.getElementById(id);
const isPressed = pad => launchpad.pads[pad].classList.contains('tutorial-press');

test('the tutorial plays the right sounds on the right pages, with a border that is full when a pad is pressed', t => {
    const { played, advance } = openSong(t);
    assert.equal(byId('tutorial-open').hidden, false);
    tutorial.openTutorial();
    assert.equal(byId('tutorial-bar').hidden, false);
    assert.equal(byId('tutorial-open').hidden, true);
    assert.deepEqual(byId('tutorial-section').children.map(option => option.textContent), ['1', '2', '1 (2)']);

    advance(400);
    assert.equal(launchpad.pads[5].classList.contains('tutorial-cue'), true);
    assert.equal(launchpad.pads[5].style['--cue-level'], '0.500');
    assert.equal(isPressed(5), false);
    advance(420); // 20 ms after the press
    assert.equal(isPressed(5), true);
    advance(200);
    assert.equal(isPressed(5), false);
    assert.equal(launchpad.pads[5].classList.contains('tutorial-cue'), false);
    setCurrentPage(1); // the learner looks at another page
    advance(3000);
    assert.deepEqual(played, ['a.wav', 'b.wav', 'c.wav', 'd.wav', 'a.wav']);
    assert.equal(getCurrentPage(), 0);
    assert.equal(byId('tutorial-clock').textContent, '0:03 / 0:04');
});

test('"stop all" pauses the tutorial with its sounds', t => {
    const { played, stops, advance } = openSong(t);
    tutorial.openTutorial();
    advance(820);
    const before = stops();
    handleTopRowPress(TOP_ROW.STOP_ALL);
    assert.ok(stops() > before);
    advance(1000);
    assert.deepEqual(played, ['a.wav']);
});

/** Drags the position bar to a moment of the song, without letting it go. */
function drag(time) {
    byId('tutorial-seek').value = String(time);
    byId('tutorial-seek').dispatch('input', { target: byId('tutorial-seek') });
}
const drop = () => byId('tutorial-seek').dispatch('change', {});

test('dragging the position bar is silent, and the song goes on from where it is let go', t => {
    const { played, advance } = openSong(t);
    tutorial.openTutorial();
    advance(100);
    drag(500);
    drag(1050);
    advance(1000);
    assert.deepEqual(played, []);
    assert.equal(getCurrentPage(), 1);
    assert.equal(byId('tutorial-section').value, '1');
    drop();
    advance(100);
    assert.deepEqual(played, ['d.wav']);

    byId('tutorial-play').dispatch('click', {});
    drag(150);
    drop();
    advance(1000);
    assert.deepEqual(played, ['d.wav'], 'paused before, paused after');

    byId('tutorial-play').dispatch('click', {});
    drag(Number(byId('tutorial-seek').max));
    drop();
    advance(1000);
    assert.deepEqual(played, ['d.wav'], 'let go at the end, it does not start again');
});

test('after a jump the pads have the step of that moment, and the first one once it is closed', t => {
    const { played, advance } = openSong(t);
    tutorial.openTutorial();
    drag(150);
    triggerPad(5); // by hand, still paused
    assert.deepEqual(played, ['b.wav']);
    drag(150);
    tutorial.closeTutorial();
    advance(100);
    triggerPad(5);
    assert.deepEqual(played, ['b.wav', 'a.wav']);
    releasePad(5);
});

test('presses close together are one step, whatever their order', () => {
    const steps = buildPracticeSteps(buildPerformanceTimeline([
        { time: 0, pad: 1 }, { time: 30, pad: 2 }, { time: 60, pad: 1 }, { time: 300, pad: 3 }, { time: 310, page: 1 }, { time: 320, pad: 4 }
    ]));
    assert.deepEqual(steps.map(({ time, page, pads }) => [time, page, [...pads.keys()]]), [[0, 0, [1, 2]], [60, 0, [1]], [300, 0, [3]], [320, 1, [4]]]);
});

test('a chord is complete when all its pads were pressed; a pad to press again starts to fill again', () => {
    const practice = new PerformancePractice(buildPerformanceTimeline([{ time: 1000, pad: 1 }, { time: 1010, pad: 2 }, { time: 1200, pad: 2 }]));
    assert.equal(practice.press(1, 0, 100), null, 'its cue is not there yet');
    assert.equal(practice.press(1, 1, 1000), null, 'another page');
    assert.deepEqual(practice.press(2, 0, 900), { presses: 0, completed: null });
    assert.equal(practice.press(2, 0, 900), null, 'already pressed');
    assert.deepEqual(practice.getCues(1000, 0, Infinity), [{ pad: 1, level: 1 }, { pad: 2, level: 0 }]);
    assert.deepEqual(practice.press(1, 0, 1000), { presses: 0, completed: 1000 });
    assert.equal(practice.getWaitTime(), 1200);
    assert.deepEqual(practice.getCues(1100, 0, Infinity), [{ pad: 2, level: 0.5 }]);
    assert.deepEqual(practice.press(2, 0, 1200), { presses: 1, completed: 1200 });
    assert.equal(practice.getWaitTime(), Infinity);

    const twice = new PerformancePractice(buildPerformanceTimeline([{ time: 1000, pad: 1 }, { time: 1000, pad: 1 }]));
    twice.press(1, 0, 1000);
    assert.deepEqual(twice.getCues(1000, 0, Infinity), [{ pad: 1, level: 1 }], 'pressed twice at once, it is due again');
});

/** Chooses what the tutorial does, as its menu would. */
function chooseMode(mode) {
    byId('tutorial-mode').value = mode;
    byId('tutorial-mode').dispatch('change', {});
}
const tap = pad => { triggerPad(pad); releasePad(pad); };

test('in "your turn" the song waits for the right pad and the right page', t => {
    const { played, advance } = openSong(t);
    chooseMode('practice');
    registerById('notification-container');
    tutorial.openTutorial();
    assert.equal(byId('notification-container').children.length, 1, 'it says that the song waits');
    advance(5000);
    assert.deepEqual(played, [], 'nothing plays by itself');
    assert.equal(byId('tutorial-clock').textContent, '0:00 / 0:04');
    assert.equal(isPressed(5), true, 'it waits, with a full border');

    tap(6);
    advance(500);
    assert.equal(isPressed(5), true, 'a wrong pad does not count');
    tap(5);
    advance(20);
    assert.equal(isPressed(5), false);
    advance(500);
    tap(5);
    advance(500);
    tap(6);
    advance(5000);
    assert.equal(getCurrentPage(), 0, 'the page is up to the learner');
    tap(7);
    assert.equal(launchpad.pads[7].classList.contains('tutorial-cue'), false, 'first the page');
    setCurrentPage(1);
    advance(20);
    assert.equal(isPressed(7), true);
    tap(7);
    setCurrentPage(0);
    advance(5000);
    tap(5);
    advance(5000);
    assert.deepEqual(played, ['c.wav', 'a.wav', 'b.wav', 'c.wav', 'd.wav', 'a.wav']);
    assert.equal(byId('tutorial-clock').textContent, '0:04 / 0:04', 'then it ends');
});

/** A chord, pads 5 and 6, whose first pad leads to page 2, where pad 7 is next. */
function createPagedProject() {
    const project = createProject();
    project.performance = [{ time: 100, pad: 5 }, { time: 110, pad: 6 }, { time: 1000, page: 1 }, { time: 1100, pad: 7 }];
    project.pages[0].pageChanges = Array.from({ length: 64 }, () => []);
    project.pages[0].pageChanges[5] = [1];
    return project;
}

test('in "your turn" a pad changes the page once its chord is complete, and only if it is right', t => {
    const { advance } = openSong(t, createPagedProject());
    chooseMode('practice');
    registerById('notification-container');
    tutorial.openTutorial();
    advance(1000);
    tap(5);
    advance(1000);
    assert.equal(getCurrentPage(), 0, 'pad 6 is still to press here');
    tap(6);
    advance(100);
    assert.equal(getCurrentPage(), 1);
    setCurrentPage(0);
    tap(5);
    advance(200);
    assert.equal(getCurrentPage(), 0, 'not its turn');
});

test('a pause in the middle of a chord forgets its page change', t => {
    const { advance } = openSong(t, createPagedProject());
    chooseMode('practice');
    registerById('notification-container');
    tutorial.openTutorial();
    advance(1000);
    tap(5);
    tutorial.pauseTutorial();
    tap(20);
    advance(200);
    assert.equal(getCurrentPage(), 0);
});

test('while the song plays by itself, the recording decides the page', t => {
    const { advance } = openSong(t, createPagedProject());
    chooseMode('watch');
    tutorial.openTutorial();
    advance(1500); // 700 ms of the song
    assert.equal(getCurrentPage(), 0);
    advance(400);
    assert.equal(getCurrentPage(), 1);
});

test('changing mode goes on from the same moment; wrong presses do not move the sequence of a pad', t => {
    const { played, advance } = openSong(t);
    chooseMode('watch');
    tutorial.openTutorial();
    advance(850);
    assert.deepEqual(played, ['a.wav']);
    chooseMode('practice');
    drag(150);
    drop();
    advance(500);
    tap(5); // right: its second sound
    assert.deepEqual(played, ['a.wav', 'b.wav']);
    advance(500);
    tap(5); // wrong now
    assert.equal(played.length, 3);
    chooseMode('watch');
    advance(2100);
    assert.deepEqual(played.slice(3), ['c.wav', 'd.wav', 'a.wav']);

    tutorial.closeTutorial();
    tap(5);
    assert.equal(played.at(-1), 'a.wav', 'closed, the pads are free again');
});

test('in "your turn" a repeated page starts again after its last step', t => {
    const { played, advance } = openSong(t);
    byId('tutorial-repeat').checked = true;
    chooseMode('practice');
    tutorial.openTutorial();
    byId('tutorial-section').dispatch('change', { target: { value: '1' } });
    for (let round = 0; round < 2; round++) {
        advance(1500);
        assert.equal(getCurrentPage(), 1);
        tap(7);
    }
    assert.deepEqual(played, ['d.wav', 'd.wav']);
    byId('tutorial-repeat').checked = false;
});

test('without a performance there is no tutorial', t => {
    openSong(t, createProject([]));
    assert.equal(byId('tutorial-open').hidden, true);
    tutorial.openTutorial();
    assert.equal(byId('tutorial-bar').hidden, true);
});
