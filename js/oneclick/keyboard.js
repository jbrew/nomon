import * as widgets from './widgets.js';
import * as infoscreen from './info_screens.js';
import * as kconfig from './kconfig.js';
import * as config from './config.js';
import {createOneClickEngine, CLOCK_IDS} from './engine/session.mjs';
import {theme, wordsPerLetter, layout, letterModel, topLayout, predictionPosition, rankedLayout, likelyCount, switchHeadings, spinSearch, spinCompletions, spinComplete} from './theme.js';
import {TopClockGrid} from './top-clock-grid.js';
import {SwitchClockGrid} from './eow-clock-grid.js';
import {Settings} from './settings.js';
import {HoldSwitch, SwitchFocus, switchTiming} from './single-switch.mjs';
import {createPredictionTransport} from './prediction-transport.mjs?v=trial1';

import {makeCorsRequest} from "../cors_request.js";

const eow_wait_ms = 2000;

/**
 * In two-switch mode, seconds of rest before Settings joins the Enter clocks.
 * @type {number}
 */
const settings_rest_s = 10;

/**
 * A sign across the whole screen that a press registered (the team's notes, 28 Oct: "something that would
 * be visible across the whole screen (not specific to any letter)"): the screen's edge lights up in the
 * colour of the clocks that switch picks, blue for Space and green for Enter, then fades.
 */
class PressSign {
    constructor(hold) {
        this.el = document.createElement('div');
        this.el.className = 'press-sign';
        if (hold) {
            this.label = document.createElement('span');
            this.label.setAttribute('role', 'status');
            this.el.append(this.label);
        }
        document.body.append(this.el);
    }

    show(is_enter, label = '') {
        if (this.label) this.label.textContent = label;
        this.el.style.setProperty('--sign', is_enter == null ? theme.hand.stale : is_enter ? theme.hand.word : theme.hand.letter);
        this.animation?.cancel();
        const frames = label ? [{opacity: 1}, {opacity: 1, offset: .4}, {opacity: 0}] : [{opacity: 1}, {opacity: 0}];
        this.animation = this.el.animate(frames, {duration: is_enter == null ? 1300 : 450, easing: 'ease-out'});
    }
}

/**
 * The main class that orchestrates the interactive aspects of the keyboard.
 * @param {number} user_id - The id of the current user. If no backend, then null.
 * @param {boolean} first_load - Whether it is the users first time. If no backend, then null.
 * @param {Array|null} prev_data - Prior calibration and preferences data for the user. If no backend, then null.
 */
export class Keyboard{
    constructor(user_id, first_load, prev_data, {transport, trial, unigrams, now = () => Date.now() / 1000} = {}){
        console.log(prev_data);
        this.user_id = user_id;
        this.prev_data = prev_data;


        this.keygrid_canvas = new widgets.KeyboardCanvas("key_grid", 1);
        this.clockface_canvas = new widgets.KeyboardCanvas("clock_face", 2);
        this.clockhand_canvas = new widgets.KeyboardCanvas("clock_hand", 3);
        this.output_canvas = new widgets.OutputCanvas("output", this.keygrid_canvas.screen_height / 2 + this.keygrid_canvas.topbar_height, 1);

        this.clockface_canvas_word = new widgets.OutputCanvas("clock_face_word", this.keygrid_canvas.screen_height / 2 + this.keygrid_canvas.topbar_height, 2);
        this.clockhand_canvas_word = new widgets.OutputCanvas("clock_hand_word", this.keygrid_canvas.screen_height / 2 + this.keygrid_canvas.topbar_height, 3);

        const params = new URLSearchParams(location.search);
        const timing = switchTiming(params, prev_data?.rotate_index);
        this.focus = timing.letterRotations ? new SwitchFocus(timing.letterRotations, timing.wordRotations) : null;
        this.hold = timing.holdMs ? new HoldSwitch(timing.holdMs, (words, press) => this.resolve_hold(words, press)) : null;
        if (this.hold) {
            document.getElementById('hold-threshold').textContent = timing.holdMs + ' ms';
            window.addEventListener('keyup', e => {
                if (e.key === ' ') this.hold.release();
            });
            const cancel = () => this.hold.cancel();
            window.addEventListener('blur', cancel);
            window.addEventListener('pagehide', cancel);
            document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
        }
        this.show_letter_ranks = layout === 'spin' && params.get('letterRanks') === '1';
        const phasePolicy = key => layout === 'eow' && !this.focus && params.get(key) === 'bonaker' ? 'bonaker' : null;
        const letterPhase = layout === 'spin' && params.get('letterPhase') === 'blend' ? 'blend' : phasePolicy('letterPhase');
        const wordPhase = phasePolicy('wordPhase');
        const weight = (params.get('uniformWeight') ?? (layout === 'spin' ? params.get('spinUniformWeight') : null))?.trim();
        const uniformWeight = weight && Number(weight) >= 0 && Number(weight) <= 1 ? Number(weight) : undefined;
        const phaseSeed = params.get('phaseSeed') ?? params.get('seed') ?? crypto.getRandomValues(new Uint32Array(1))[0];
        if (this.focus) {
            this.focus_label = document.getElementById('switch-focus');
            this.focus_label.hidden = false;
            // The drawing surfaces are shared by every clock in the keyboard,
            // including those recreated on resize or after a prediction reply.
            this.keygrid_canvas.focus = this.clockface_canvas.focus = this.clockface_canvas_word.focus = this.focus;
        }
        this.run_on_focus = false;

        window.addEventListener('keydown', function (e) {
           if (trial && (e.key === "Tab" || e.target.id === "trial-finish")) return;
           e.preventDefault();
           if (this.focus && (e.key !== " " || e.repeat)) return;
           if ((e.repeat && (switchHeadings || e.key === 'Enter')) || this.engine_snapshot.eow?.view === 'waiting') return;
           if (this.hold) {
               if (e.key !== ' ' || e.repeat || !this.full_init || !document.hasFocus() ||
                   this.in_info_screen || this.in_finished_screen || this.trial?.finished) return;
               this.hold.start({time: this.now(), state: this.engine_snapshot, settings: !!this.settings?.open,
                   settingTime: performance.now() / 1000, downMs: this.trial?.elapsed()});
               return;
           }
           if (this.focus?.loadingWords) return;
           const words = this.focus ? !this.settings?.open && this.focus.group === 'words' : e.key === "Enter";
           if (words && !this.settings?.open && !this.can_select_word()) return;
           if (this.press_sign && (e.key === " " || e.key === "Enter")) this.press_sign.show(words);
           // While Settings is open, it takes the switch presses.
           if (this.settings && this.settings.open) {
              if (e.key === " ") this.settings.on_press();
              else if (e.key === "Enter") this.settings.on_enter();
              return;
           }
           if (words) this.on_enter();
           else if (e.key === " ") this.on_press();
        }.bind(this), false);



        // document.onkeypress = function() {this.on_press();}.bind(this);
        document.onmousedown = function() {
            this.increment_info_screen();}.bind(this);
        window.addEventListener("resize", this.displayWindowSize.bind(this));

        this.left_context = "";
        this.lm_prefix = "";

        this.init_locs();
        this.rotate_index = timing.letterSpeed;
        this.word_rotate_index = timing.wordSpeed;
        this.time_rotate = config.period_li[this.rotate_index];

        this.typed = "";
        this.context = "";
        this.old_context_li = [""];
        this.skip_hist = false;
        this.last_selection;

        this.full_init=false;
        this.fetched_words = false;
        this.trial = trial;
        if (trial) {
            trial.theme = theme.name;
            trial.layout = layout;
            trial.predictionPosition = predictionPosition;
            trial.initialSpeed = this.rotate_index;
            trial.wordsPerLetter = rankedLayout ? null : wordsPerLetter;
            trial.likelyCount = likelyCount;
            if (layout === 'spin') Object.assign(trial, {spinSearch, spinCompletions, spinComplete});
            trial.initialTiming = timing;
            trial.letterPhase = letterPhase;
            trial.wordPhase = wordPhase;
        }
        this.now = now;
        this.transport = transport ?? createPredictionTransport(params, message => {
            if (trial && !trial.finished && message) trial.connectionEvents.push({at_ms: trial.elapsed(), message});
            const status = document.getElementById('prediction-status');
            status.textContent = message;
            status.hidden = !message;
        }, (model, mean, maximum) => {
            if (trial) trial.model = model;
            document.getElementById('prediction-model').textContent = model;
            document.getElementById('latency-mean').textContent = mean === null ? '—' : Math.round(mean);
            document.getElementById('latency-max').textContent = maximum === null ? '—' : Math.round(maximum);
        }, trial);
        const hasSettings = layout !== 'spin' && (topLayout || theme.finish_card);
        this.engine = createOneClickEngine({rotateIndex: this.rotate_index, wordRotateIndex: this.word_rotate_index,
            wordsPerLetter, top5: layout === 'top5', top6: layout === 'top6', likelyCount,
            eow: layout === 'eow', spin: layout === 'spin', spinSearch, spinCompletions, spinComplete,
            letterModel, unigrams, letterPhase, phaseSeed, wordPhase, uniformWeight,
            commands: hasSettings && layout !== 'eow' ? [{idle: true, preserveInput: topLayout || !!this.focus || !!this.hold, label: 'Settings', name: 'settings'}] : []});
        this.last_press_time = null;
        this.idle_offered = false;
        this.engine_snapshot = this.engine.getSnapshot();

        this.start_tutorial = first_load;
        this.in_info_screen = first_load;

        this.in_tutorial = false;
        this.in_finished_screen = false;
        this.in_word_selection = false;
        this.word_options = [];
        this.word_clock_start_times = []; // Track when each word clock started
        this.init_ui();
        if (this.focus) this.focus_label.textContent = 'Loading clocks…';
        this.settings = hasSettings ? new Settings(this) : null;
        this.press_sign = theme.finish_card || this.hold ? new PressSign(this.hold) : null;
        this.send_engine_event({type: "initialize", time: this.now()});
    }

    /**
     * Dispatches host events, renders engine state, and executes prediction effects.
     */
    send_engine_event(event, aimedState = this.engine_snapshot){
        if (event.type === 'enter' && !this.can_select_word()) return this.engine_snapshot;
        if (this.trial?.finished && (event.type === 'space' || event.type === 'enter')) return this.engine_snapshot;
        const {snapshot, effects} = this.engine.dispatch(event);
        const previous = this.engine_snapshot;
        this.trial?.observe(event, aimedState, snapshot,
            event.type === 'space' || event.type === 'enter' ? this.switch_timing() : null);
        this.engine_snapshot = snapshot;
        this.full_init = snapshot.ready;
        this.typed = snapshot.typed;
        this.typed_versions = snapshot.typed_versions;
        this.valid_word_indices = snapshot.valid_word_indices;
        this.words_by_letter = snapshot.words_by_letter;
        this.best_words = snapshot.best_words;
        this.argmax_actual_typed_word = snapshot.literal_word;
        this.top_word = snapshot.top_word;
        if (snapshot.ready) {
            if (!previous.ready) this.render_focus(true);
            if (this.show_letter_ranks && (snapshot.spin.revision !== previous.spin.revision ||
                snapshot.phased_seq !== previous.phased_seq)) {
                // Spin's local scores are ready on Space. Blended scores arrive with the words.
                const current = snapshot.observations.length && snapshot.phased_seq === snapshot.press_seq;
                this.keygrid.set_letter_ranks(current ? snapshot.cscores : []);
            }
            const openingMenu = snapshot.eow?.view === 'menu' && previous.eow.view !== 'menu';
            if (event.type === 'enter' || openingMenu) {
                // A fresh menu with word choices gets a full word window.
                const words = snapshot.typed.length > previous.typed.length ||
                    (openingMenu && snapshot.valid_word_indices.length);
                this.note_press(words ? 'words' : 'letters');
            } else if (this.focus?.loadingWords && snapshot.word_response_complete) {
                this.reset_focus('words');
            }
            if (snapshot.eow && snapshot.eow.view !== previous.eow.view) {
                clearTimeout(this.eow_timer);
                if (snapshot.eow.view === 'waiting') {
                    this.eow_timer = setTimeout(() => this.send_engine_event({
                        type: 'eow-timeout', eowRevision: snapshot.eow.revision, time: this.now()
                    }), eow_wait_ms);
                }
            }
            if (snapshot.layout_revision !== previous.layout_revision) {
                this.show_words_loading(!snapshot.word_response_complete);
                this.render_word_clocks();
                if (event.type !== "word-clock-reflow") {
                    if (snapshot.word_response_complete || snapshot.eow) {
                        this.textbox.draw_text(snapshot.typed, snapshot.top_word, snapshot.observations.length);
                    }
                    if (!switchHeadings) {
                        for (const item of snapshot.letters.clocks) {
                            const clock = this.clockgrid.clocks[this.clockgrid.get_letter_clock_index(item.id)];
                            clock.highlighted = true;
                            clock.draw_face();
                        }
                    }
                }
            } else if (previous.word_response_complete && !snapshot.word_response_complete) {
                this.show_words_loading(true);
                this.render_word_clocks();
            }
            const action = event.type === 'enter' || (event.type === 'space' && previous.eow?.view === 'menu');
            if (action && (snapshot.typed !== previous.typed)) {
                this.textbox.draw_text(snapshot.typed);
                this.refresh_gaussian_plot();
            }
            const selection = snapshot.last_selection;
            if (action && selection?.command === "settings" && this.settings) {
                if (!topLayout && !this.focus && !this.hold) this.textbox.draw_text(snapshot.typed);
                this.settings.show();
            }
            if (event.type === "frame") this.render_clock_hands(event.group);
            // Local-only rankings and Spell again update before the server replies.
            if ((event.type === 'space' && snapshot.phased_seq !== previous.phased_seq) ||
                (event.type === 'enter' && snapshot.letter_phase === 'shuffle' && effects.length)) {
                this.render_clock_hands('letters');
            }
        }
        this.transport(effects, response => this.send_engine_event({...response, time: this.now()}));
        return snapshot;
    }

    render_clock_hands(group){
        const clocks = this.engine_snapshot[group].clocks;
        for (const item of clocks) {
            const clock = group === "letters"
                ? this.clockgrid.clocks[this.clockgrid.get_letter_clock_index(item.id)]
                : this.clockgrid.get_clock_for_word_logical_index(item.id, this.wordgrid);
            if (!clock || clock.filler) continue;
            clock.angle = item.angle;
            clock.draw_hand();
        }
    }

    render_word_clocks(){
        const state = this.engine_snapshot;
        if (topLayout) {
            this.clockgrid.update(state);
            return;
        }
        this.clockgrid.update_word_clocks(state.words_by_letter);
        this.eowgrid.update(state.best_words, state.literal_word);
        const command = state.valid_word_indices.includes(CLOCK_IDS.command) ? state.words.clocks[CLOCK_IDS.command].label : null;
        this.wordgrid.update([], state.undo_hint?.label, command);
    }

    render_focus(initial = false){
        if (!this.focus || !this.full_init) return;
        const {group, fade, loadingWords} = this.focus;
        const words = group === 'words';
        const view = this.engine_snapshot.eow?.view;
        const changed = this.focus_label.dataset.group !== group || this.focus_loading !== loadingWords || this.focus_view !== view;
        if (!changed && this.focus_fade === fade) return;
        this.focus_fade = fade;
        if (changed) {
            this.focus_loading = loadingWords;
            this.focus_view = view;
            this.focus_label.dataset.group = group;
            const menu = view === 'menu';
            const choices = [];
            if (this.valid_word_indices.some(id => id <= CLOCK_IDS.literal)) choices.push('words');
            if (this.valid_word_indices.includes(CLOCK_IDS.undo)) choices.push('Undo');
            if (this.valid_word_indices.includes(CLOCK_IDS.command)) choices.push('Settings');
            this.focus_label.textContent = loadingWords || view === 'waiting' ? 'Waiting for predictions'
                : layout === 'eow' ? 'Space selects ' + (words ? (menu ? 'words' : 'words and menu') : menu ? 'actions' : 'letters')
                : !words ? 'Space selects letters'
                : 'Space selects ' + new Intl.ListFormat('en').format(choices);
        }
        if (initial) return; // The first prediction response draws the keyboard below.
        // Repaint both groups together without changing their clock phases.
        this.clockface_canvas.clear();
        this.render_word_clocks();
        if (switchHeadings) return;
        for (const clock of this.clockgrid.clocks) {
            if (!clock.is_word_clock) clock.draw_face();
        }
        if (!topLayout) this.refresh_gaussian_plot();
        this.render_clock_hands('letters');
        this.render_clock_hands('words');
    }

    reset_focus(group = 'letters'){
        if (!this.focus) return;
        this.focus.reset(group, group === 'words' && !this.engine_snapshot.word_response_complete);
        this.render_focus();
    }

    switch_timing(){
        const speeds = {letterSpeed: this.rotate_index, wordSpeed: this.word_rotate_index};
        if (this.hold) return {...speeds, holdMs: this.hold.holdMs};
        if (!this.focus) return speeds;
        return {...speeds, letterRotations: this.focus.letterRotations, wordRotations: this.focus.wordRotations};
    }

    save_timing(url){
        if (this.focus) url.searchParams.delete('rotations');
        for (const [key, value] of Object.entries(this.switch_timing())) url.searchParams.set(key, value);
    }

    /**
     * Greys out the word clocks while newer word predictions load, so it is clear that the
     * words on screen are from before the last press. Called with false when the new words
     * arrive; they are then drawn as usual.
     * @param {boolean} stale - Whether a word prediction request is outstanding.
     */
    show_words_loading(stale){
        if (topLayout) {
            this.clockgrid.stale = stale;
            return;
        }
        this.wordgrid.stale = stale;
        for (const clock of this.clockgrid.clocks.concat(this.eowgrid.clocks)) {
            if (clock.is_word_clock) clock.stale = stale;
        }
    }

    can_select_word(){
        return this.engine_snapshot.word_response_complete && this.valid_word_indices.length > 0;
    }

    /**
     * Initializes the UI aspects (KeyGrid, ClockGrid, Clocks, Labels, WordSelector, TextBox).
     */
    init_ui(){
        this.speed_slider = document.getElementById("speed_slider");
        this.speed_slider_output = document.getElementById("speed_slider_value");
        this.speed_slider_output.innerHTML = this.rotate_index;
        this.speed_slider.value = this.rotate_index;

        this.speed_slider.oninput = () => this.change_speed(this.speed_slider.value);
        this.word_speed_slider = document.getElementById('word_speed_slider');
        this.word_speed_output = document.getElementById('word_speed_slider_value');
        this.word_speed_slider.value = this.word_speed_output.textContent = this.word_rotate_index;
        this.word_speed_slider.oninput = () => this.change_speed(this.word_speed_slider.value, 'words');

        // this.tutorial_button = document.getElementById("tutorial_button");
        // this.tutorial_button.onclick = function(){
        //     if (!this.in_session && !this.in_info_screen) {
        //         if (this.in_tutorial){
        //             this.end_tutorial();
        //             this.session_button.className = "btn clickable";
        //             this.change_user_button.className = "btn clickable";
        //             this.info_button.className = "btn clickable";
        //         } else {
        //             this.init_tutorial();
        //             this.session_button.className = "btn unclickable";
        //             this.change_user_button.className = "btn unclickable";
        //             this.info_button.className = "btn unclickable";
        //         }
        //
        //     }
        // }.bind(this);

        this.change_user_button = document.getElementById("send_button");
        if (this.user_id) {
            this.change_user_button.onclick = function () {
                if (!this.in_tutorial && !this.in_session && !this.in_info_screen) {
                    var login_url = "../index.php";
                    window.open(login_url, '_self');
                }
            }.bind(this);
        } else {
            this.change_user_button.value = "RCS Keyboard";
            this.change_user_button.onclick = function () {
                var keyboard_url = "./rowcol.html?emoji=".concat(this.emoji_keyboard.toString());
                window.open(keyboard_url, '_self');
            }.bind(this);
        }

        this.session_button = document.getElementById("session_button");
        if (this.user_id) {
            this.session_button.onclick = function () {
                if (!this.in_tutorial && !this.in_info_screen) {
                    this.study_manager.request_session_data();
                }
            }.bind(this);
            this.session_time_label = document.getElementById("session_timer");
        } else {
            document.getElementById("info_label").innerHTML =`<b>Welcome to the Nomon Keyboard! Press ? for help.</b>`;
        }

        // this.commboard_button = document.getElementById("commboard_button");
        // if (!this.user_id) {
        //     this.commboard_button.onclick = function () {
        //         var keyboard_url = "./login.html?";
        //         window.open(keyboard_url, '_self');
        //     }.bind(this);
        // }

        this.info_button = document.getElementById("help_button");
        this.info_button.onclick = function () {
            if (this.focus || this.hold || switchHeadings) {
                this.hold?.cancel();
                this.last_press_time = null;
                this.reset_focus();
                document.getElementById('instructions-overlay').style.display = 'flex';
                return;
            }
            if (!this.in_tutorial) {
                if (this.in_info_screen) {
                    this.destroy_info_screen();
                } else {
                    this.in_info_screen = true;

                    this.init_info_screen();

                }
            }
        }.bind(this);

        this.learn_checkbox = document.getElementById("checkbox_learn");
        if (this.prev_data && this.prev_data.learn !== null){
            this.learn_checkbox.checked = this.prev_data.learn;
        }else {
            this.learn_checkbox.checked = true;
        }

        this.pause_checkbox = document.getElementById("checkbox_pause");
        if (this.prev_data && this.prev_data.pause !== null){
            this.pause_checkbox.checked = this.prev_data.pause;
        }else {
            this.pause_checkbox.checked = true;
        }

        this.audio = new Audio('../audio/bell.wav');
        this.enter_audio = new Audio('../audio/enter.wav');   // add this — needs a new asset file
        this.audio_checkbox = document.getElementById("checkbox_sound");
        if (this.prev_data && this.prev_data.sound !== null){
            this.audio_checkbox.checked = this.prev_data.sound;
        }else {
            this.audio_checkbox.checked = true;
        }

        this.tts_checkbox = document.getElementById("checkbox_tts");
        if (this.prev_data && this.prev_data.tts !== null){
            this.tts_checkbox.checked = this.prev_data.tts;
        }else {
            this.tts_checkbox.checked = true;
        }

        this.font_dropdown = document.getElementById("font_dropdown");
        if (this.font_dropdown) {
            this.font_dropdown.onchange = function() {
                var current_url = new URL(window.location);
                current_url.searchParams.set('font', this.font_dropdown.value);
                window.location.href = current_url.toString();
            }.bind(this);
        }


        this.textbox = new widgets.Textbox(this.output_canvas);
        if (topLayout) {
            const letters = kconfig.key_chars;
            const rows = [letters.slice(0, 9), letters.slice(9, 18), letters.slice(18)];
            this.keygrid = new widgets.KeyGrid(this.keygrid_canvas, rows);
            this.clockgrid = switchHeadings ? new SwitchClockGrid(this) : new TopClockGrid(this);
            this.gaussian_plot = new widgets.GaussianPlot(this.output_canvas, this.clockgrid);
        } else {
            this.keygrid = new widgets.KeyGrid(this.keygrid_canvas, kconfig.alpha_target_layout);
            this.clockgrid = new widgets.ClockGrid(this, this.clockface_canvas, this.clockhand_canvas, this.keygrid,
                kconfig.alpha_target_layout, kconfig.key_chars);
            this.wordgrid = new widgets.WordGrid(this.clockface_canvas_word, this.clockhand_canvas_word, this.output_canvas, 1);
            this.eowgrid = new widgets.EowGrid(this.clockface_canvas_word, this.clockhand_canvas_word,
                this.output_canvas, kconfig.n_best + 1);
            this.gaussian_plot = new widgets.GaussianPlot(this.clockface_canvas, this.clockgrid);
        }
        this.valid_word_indices = [];
        this.words_by_letter = {};


        if (this.in_info_screen){
            this.init_info_screen();
        }
    }
    init_info_screen(){
        this.info_canvas = new widgets.KeyboardCanvas("info", 4);
        this.info_canvas.calculate_size(0);
        this.info_screen = new infoscreen.InfoScreen(this, this.info_canvas);

        this.session_button.className = "btn unclickable";
        this.change_user_button.className = "btn unclickable";
        // this.tutorial_button.className = "btn unclickable";
    }
    increment_info_screen(){
        if (this.in_info_screen){
            if (this.info_screen.screen_num <= this.info_screen.num_screens){
                this.info_screen.increment_screen();
            } else {
                this.destroy_info_screen();
            }
        }
    }
    destroy_info_screen(){
        if (this.in_info_screen) {
            this.info_canvas.ctx.clearRect(0, 0, this.info_canvas.screen_width, this.info_canvas.screen_height);

            this.in_info_screen = false;
        }
    }

    /**
     * Changes the speed of clock rotation. Triggered by moving the speed slider.
     * @param {number} index - The index (1-20) of the clock period list for the speed change.
     */
    change_speed(index, group = 'letters'){
        this.hold?.cancel();
        const speed = Number(index);
        if (!Number.isInteger(speed) || speed < 1 || !config.period_li[speed]) throw new RangeError('Invalid speed index');
        this.send_engine_event({type: 'speed-change', group, index: speed});
        if (group === 'words') {
            this.word_rotate_index = speed;
            this.word_speed_slider.value = this.word_speed_output.textContent = speed;
        } else {
            this.rotate_index = speed;
            this.time_rotate = config.period_li[speed];
            this.speed_slider.value = this.speed_slider_output.textContent = speed;
        }
        const menu = this.engine_snapshot.eow?.view === 'menu';
        if (!menu || group === 'words') {
            if (this.full_init) {
                this.render_clock_hands(group);
                if (menu) this.render_clock_hands('letters');
            }
            this.reset_focus(menu ? this.focus?.group : 'letters');
        }
        if (!this.settings?.open) {
            const url = new URL(location.href);
            this.save_timing(url);
            history.replaceState(null, '', url);
        }
    }

    // Only the physical keydown determines which clock was at noon. Keep
    // animating while deciding, and never select a newly arrived prediction.
    resolve_hold(words, {aim, gesture}){
        const {state, time, settings} = aim;
        if (!document.hasFocus() || this.trial?.finished || settings !== !!this.settings?.open) return;
        if (words && !settings && (!state.word_response_complete || !state.valid_word_indices.length ||
            !this.can_select_word() || state.layout_revision !== this.engine_snapshot.layout_revision)) {
            this.press_sign.show(null, 'Hold again when ready');
            return;
        }
        this.press_sign.show(words, words ? 'Hold' : 'Tap');
        if (settings) {
            if (words) this.settings.on_enter();
            else this.settings.on_press(aim.settingTime);
            return;
        }
        if (!words) this.note_press();
        this.play_audio(words);
        this.send_engine_event({type: words ? 'enter' : 'space', time,
            pressFrame: words ? state.words : state.letters, gesture, downMs: aim.downMs}, state);
    }

    /**
     * Triggers the inference process after a switch press event.
     */
    on_press(){
        this.note_press();
        if (document.hasFocus()) {
            this.play_audio(false);
            if (!this.in_info_screen && !this.in_finished_screen && this.full_init) {
                // Use the instant of the press, before restoring faded clocks.
                const time = this.focus ? this.last_press_time : this.now();
                if (this.in_tutorial) this.tutorial_manager.on_press(time);
                this.send_engine_event({type: "space", time});
            }
        }
    }

    on_enter(){
        // Capture the press before any single-switch focus redraw.
        const time = this.now();
        if (document.hasFocus()) {
            this.play_audio(true);
            if (!this.in_info_screen && !this.in_finished_screen && this.full_init) {
                this.send_engine_event({type: "enter", time});
            }
        }
    }

    refresh_gaussian_plot(){
        if (!this.gaussian_plot) return;
        const model = this.engine_snapshot?.delay_model;
        if (!model) this.gaussian_plot.draw();
        else this.gaussian_plot.update(model.mu, model.sigma2, model.n_samples);
    }

    /**
     * Highlights the KeyGrid following a selection.
     */
    start_pause(){
        this.keygrid.in_pause = true;
        this.keygrid.draw_layout();
        setTimeout(this.end_pause.bind(this), kconfig.pause_length);
        this.clockgrid.undo_label.draw_text();
    }

    /**
     * Ends the highlight of the KeyGrid following a selection after the timeout.
     */
    end_pause(){
        this.keygrid.in_pause = false;
        this.keygrid.draw_layout();
        this.clockgrid.undo_label.draw_text();
    }

    /**
     * Highlights the selected clock following a selection.
     * @param {number} clock_index - The index of the selected clock.
     */
    highlight_winner(clock_index){
        this.winner_clock = this.clockgrid.clocks[clock_index];
        this.winner_clock.winner = true;
        this.winner_clock.draw_face();
        setTimeout(this.unhighlight_winner.bind(this), kconfig.pause_length);
    }
    /**
     * Ends the highlight of the previously selected clock after the timeout.
     */
    unhighlight_winner(){
        this.winner_clock.winner = false;
        this.winner_clock.draw_face();
    }

    /** Preserve the existing resize-triggered reflow through the shared engine. */
    update_inline_word_clocks(){
        this.send_engine_event({type: "word-clock-reflow"});
    }

    init_locs(){
        var key_chars = kconfig.key_chars;
        this.N_rows = key_chars.length;
        this.N_keys_row = [];
        this.N_keys = 0;
        var row;
        var col;
        for (row = 0; row < this.N_rows; row++){

            var n_keys = key_chars[row].length;

            this.N_keys_row.push(n_keys);
            this.N_keys += n_keys;
        }

        // var word_clock_offset = 7 * kconfig.clock_rad;
        // var rect_offset = word_clock_offset - kconfig.clock_rad;
        // var word_offset = 8.5 * kconfig.clock_rad;
        // var rect_end = rect_offset + kconfig.word_w;

        this.clock_centers = [];
        this.char_locs = [];
        this.rect_locs = [];
        this.keys_li = [];
        this.keys_ref = [];
        var index = 0;
        var key = 0;

        this.index_to_wk = [];
        for (row = 0; row < this.N_rows; row++){
            for (col = 0; col < this.N_keys_row[row]; col ++){

                // key character
                // reference to index of key character
                var key_char = key_chars[row][col];
                this.keys_li.push(key_chars[row][col]);
                this.keys_ref.push(index);
                this.index_to_wk.push(key);
                // key character position
                this.char_locs.push([0, 0]);
                //  clock position for key character
                this.clock_centers.push([0, 0]);
                index += 1;
                key += 1;
            }
        }
    }
    draw_words() {
        this.words_li = this.lm.word_predictions;
        this.word_freq_li = this.lm.word_prediction_probs;
        this.key_freq_li = this.lm.key_probs;

        this.word_id = [];
        this.word_pair = [];
        var word = 0;
        var index = 0;
        var windex = 0;
        this.words_on = [];
        this.words_off = [];
        this.word_list = [];

        var len_con = this.context.length;
        var key;
        var pred;
        var word_str;
        for (key = 0; key < this.N_alpha_keys; key++){
            for (pred = 0; pred < this.n_pred; pred++){
                word_str = this.words_li[key][pred];
                var len_word = word_str.length;

                this.word_pair.push([key, pred]);
                if (word_str == '') {
                    this.words_off.push(index);
                }
                else{
                    this.words_on.push(index);
                }
                windex += 1;
                word += 1;
                index += 1;
            }
            this.words_on.push(index);
            this.word_pair.push([key,]);
            index += 1;
        }
        for (key = this.N_alpha_keys; key < this.N_keys; key++){
            for (pred =0; pred < this.n_pred; pred++) {
                word_str = this.words_li[key][pred];
                this.word_pair.push([key, pred]);
                this.words_off.push(index);
                index += 1;
            }
            this.words_on.push(index);
            this.word_pair.push([key,]);
            index += 1;
        }
    }

    /**
     * Formats the word and character probabilities from the language model for use in the inference module. If the user selected undo, the prior is initialized as uniform.
     * @param {boolean} undo - Whether the previous round selected the undo option.
     */
    gen_word_prior(undo){
        this.word_score_prior = [];
        var N_on = this.words_on.length;

        var index;
        var i;
        var key;
        var pred;
        var prob;
        var pair;

        if (!undo) {
            for (i in this.words_on) {
                index = this.words_on[i];
                pair = this.word_pair[index];
                //  word case
                if (pair.length == 2) {
                    key = pair[0];
                    pred = pair[1];
                    prob = this.word_freq_li[key][pred] + Math.log(kconfig.rem_prob);
                    this.word_score_prior.push(prob);
                } else {
                    key = pair[0];
                    if (this.emoji_keyboard){
                        prob = Math.log(1/60);
                    } else {
                        prob = this.key_freq_li[key];
                    }

                    // prob = prob + Math.log(kconfig.rem_prob);
                    // if (this.keys_li[key] == kconfig.mybad_char) {
                    //     prob = Math.log(kconfig.undo_prob);
                    // }
                    // if (this.keys_li[key] == kconfig.back_char) {
                    //     prob = Math.log(kconfig.back_prob);
                    // }
                    // if (this.keys_li[key] == kconfig.clear_char) {
                    //     prob = Math.log(kconfig.undo_prob);
                    // }

                    this.word_score_prior.push(prob);
                }
            }
        } else {
            for (i in this.words_on) {
                index = this.words_on[i];
                pair = this.word_pair[index];
                if (pair.length == 1) {
                    key = pair[0]
                    if (this.keys_li[key] == kconfig.mybad_char || this.keys_li[key] == kconfig.yourbad_char) {
                        prob = kconfig.undo_prob;
                        this.word_score_prior.push(Math.log(prob));
                    } else {
                        this.word_score_prior.push(-Infinity);
                    }
                } else {
                    this.word_score_prior.append(-Infinity);
                }
            }
        }
    }
    /**
     *
     */
    draw_typed(){
        if (this.in_session) {
            previous_text = previous_text.slice(this.study_manager.cur_phrase.length + 1, previous_text.length);
        }

        var undo_text;
        if (this.typed_versions.length > 1) {
            const last_typed = this.typed_versions[this.typed_versions.length - 1];
            if (this.typed.length == 0) {
                undo_text = "Clear";
            }
            else if (last_typed.length > this.typed.length) {
                undo_text = "Delete";
            }
            else if ([". ", ", ", "! ", "? "].includes(this.typed.slice(this.typed.length - 2, this.typed.length))) {
                undo_text = this.typed.charAt(this.typed.length - 2);
            } else {
                undo_text = this.typed.slice(last_typed.length, this.typed.length);
            }
        } else {
            undo_text = this.typed;
        }

        this.textbox.draw_text(this.typed);

        this.previous_undo_text = undo_text;
        this.clockgrid.undo_label.text = undo_text;
        this.clockgrid.undo_label.draw_text();
    }
    speak_sentence(sentence){
        if (sentence.length > 0) {
            let speakText = sentence.trim();
            
            const speech = new SpeechSynthesisUtterance(speakText);
            speech.lang = 'en-US';
            window.speechSynthesis.speak(speech);
        }
    }
    update_text(new_text){
        this.typed_versions.push(this.typed);
        this.typed = new_text;
        this.textbox.draw_text(this.typed);
    }
    make_choice(index){
        var is_undo = false;
        var is_equalize = false;
        var is_backspace = false;

        var new_char = null;
        var new_word = null;
        var selection = null;

        // // # now pause (if desired)
        // if self.pause_set == 1:
        //     self.on_pause()
        //     self.mainWidget.pause_timer.start(kconfig.pause_length)

        // # highlight winner
        this.previous_winner = index;
        // this.highlight_winner(index);

        var i;
        // # if selected a key
        if ((index - this.n_pred) % (this.n_pred + 1) == 0){
            new_char = this.clockgrid.clocks[index].text;
            new_char = new_char.replace("Undo", kconfig.mybad_char);
            new_char = new_char.replace("Backspace", kconfig.back_char);
            new_char = new_char.replace("Clear", kconfig.clear_char);
            new_char = new_char.replace("TTS", kconfig.tts_char);
            selection = new_char;


            // # special characters
            if (new_char == kconfig.space_char || new_char == '_') {
                new_char = ' ';
                this.old_context_li.push(this.context);
                this.typed = this.typed.concat(new_char);
                this.context = "";
                this.last_add_li.push(1);
            }
            else if (new_char == kconfig.mybad_char || new_char == kconfig.yourbad_char){

                if (this.typed_versions.length > 0){
                    this.typed = this.typed_versions.pop();
                    this.draw_typed();
                }
                if (new_char == kconfig.yourbad_char) {
                    is_equalize = true;
                }
                new_char = '';
                is_undo = true;
            }
            else if (new_char == kconfig.back_char){
                is_backspace = true;
                // # if delete the last character that turn
                this.old_context_li.push(this.context);

                var lt = this.typed.length;
                if (lt > 0){
                    this.btyped = this.btyped.concat(this.typed.charAt(this.typed.length-1));
                    this.last_add_li.push(-1);
                    this.update_text(this.typed.slice(0, this.typed.length-1));
                    lt -= 1;
                    if (lt == 0) {
                        this.context = "";
                    }
                    else if (this.context.length > 0)
                        this.context = this.context.slice(0, this.context.length - 1);
                    // else if (!this.typed[-1].match(/[a-z]/i)) {
                    //     this.context = "";
                    // }
                    // else{
                    //     i = -1;
                    //     while ((i >= -lt) && (this.typed[i].match(/[a-z]/i))){
                    //         i -= 1;
                    //         this.context = this.typed.splice(i + 1, lt);
                    //     }
                    // }
                }
                new_char = '';
            }
            else if (new_char == kconfig.clear_char) {
                new_char = ' ';
                this.old_context_li.push(this.context);
                this.context = "";
                this.ctyped.push(this.typed);
                this.last_add_li.push(-2);

                this.update_text('');

                this.clear_text = true;
            }
            else if (new_char == kconfig.tts_char) {
                this.speak_sentence(this.typed);
                new_char = '';
                this.last_add_li.push(0);
            }
            else if (kconfig.emoji_main_chars.includes(new_char)){
                console.log("EMOJI");
                this.old_context_li.push(this.context);
                this.context.concat(new_char);
                this.last_add_li.push(new_char.length);
                this.update_text(this.typed.concat(new_char));
            }
            else if (kconfig.main_chars.includes(new_char)) {
                this.old_context_li.push(this.context);
                this.context.concat(new_char);
                this.last_add_li.push(1);
                this.update_text(this.typed.concat(new_char));
            }
            else if (kconfig.break_chars.includes(new_char)) {
                if (this.tts_checkbox.checked && ['.', '?', '!'].includes(new_char)){
                    const sentence = this.typed.split(/[.?!]/).pop().trim();
                    this.speak_sentence(sentence);
                }
                this.old_context_li.push(this.context);
                this.context = "";
                this.last_add_li.push(1);
                this.update_text(this.typed.concat(new_char).replace(/ ([.!?,])/g, "$1 "));
                // if " " + new_char in self.typed:
                //     self.last_add_li.concat(2);
                //     self.typed = self.typed.replace(" " + new_char, new_char + " ");
            }
            else{
                this.old_context_li.push(this.context);
                this.update_text(this.typed.concat(new_char));
                this.last_add_li.push(1);
            }
        }
        else{
            var key = this.index_to_wk[index];
            var pred = this.index_to_wk[index] % kconfig.n_pred;
            new_word = this.clockgrid.clocks[index].text;
            if (!this.emoji_keyboard && new_word.charAt(new_word.length - 1) !== " "){
                new_word = new_word.concat(" ");
            }
            selection = new_word;
            var context_length = this.lm_prefix.length;

            // if (context_length > 0){
            //     this.typed = this.typed.slice(context_length, this.typed.length);
            // }
            this.update_text(this.left_context.concat(new_word));
            // this.typed = this.typed.concat(new_word);
            this.last_add_li.push(new_word.length - this.lm_prefix.length);
            this.old_context_li.push(this.context);
            this.context = "";
        }
        // # update the screen
        if (this.context != ""){
            this.left_context = this.typed.split(0,this.typed.length-this.context.length);
        }
        else{
            this.left_context = this.typed;
        }

        navigator.clipboard.writeText(this.typed.trim());

        // this.draw_words();
        this.update_context();

        if (this.pause_checkbox.checked) {
            this.start_pause();
        }
        this.highlight_winner(index);

        this.is_undo = is_undo;
        this.is_equalize = is_equalize;

        // # update the word prior

        this.fetched_words = false;
        this.skip_hist = false;

        this.last_selection = selection;

        if (this.emoji_keyboard){
            this.on_word_load();
        } else  {
            this.lm.update_cache(this.left_context, this.lm_prefix, selection);
        }

        // return [this.words_on, this.words_off, this.word_score_prior, is_undo, is_equalize];
    }

    /**
     * Splits the currently typed text into left context and prefix for the language model. The prefix is the current word being typed, the left context is all the words before the current word.
     */
    update_context(){
        var space_index = this.typed.lastIndexOf(" ");
        var break_index = -1;
        for (var break_char_index in kconfig.break_chars){
            var break_char = kconfig.break_chars[break_char_index];
            break_index = Math.max(this.typed.lastIndexOf(break_char), break_index);
        }
        var context_index = Math.max(break_index, space_index);
        this.left_context = this.typed.slice(0, context_index+1);
        this.lm_prefix = this.typed.slice(context_index+1, this.typed.length);
    }

    /**
     * Repeatedly called on the interval defined in the config file. Triggers animation updates for the clock hands.
     */
    animate(){
        if (this.full_init) {
            this.send_engine_event({type: "frame", group: "letters", time: this.now()});
            this.send_engine_event({type: "frame", group: "words", time: this.now()});
            if (this.settings?.open || this.in_info_screen || this.engine_snapshot.eow?.view === 'waiting' || this.hold?.press) return;
            if (this.last_press_time === null) {
                // Reading the welcome screen does not count as a typing pause.
                const intro = document.getElementById('instructions-overlay');
                if (intro && intro.style.display !== 'none') return;
                this.note_press();
            }
            if (this.focus) {
                if (this.trial?.finished || (this.engine_snapshot.eow?.view === 'menu' && !this.valid_word_indices.length)) return;
                // With no predictions and nothing to undo, keep Space on letters.
                // Settings can still appear after a rest, even without a word window.
                if (this.focus.group === 'letters' && this.engine_snapshot.word_response_complete && !this.valid_word_indices.length) {
                    if (this.now() - this.last_press_time >= settings_rest_s) this.offer_settings();
                    return;
                }
                const wasWords = this.focus.group === 'words';
                this.focus.advance(this.engine_snapshot);
                // Adding Settings redistributes the word clocks. Do it only
                // when an unpressed word window has handed focus to letters.
                if (wasWords && this.focus.group === 'letters') this.offer_settings();
                this.render_focus();
            } else if (this.now() - this.last_press_time >= settings_rest_s) {
                this.offer_settings();
            }
        }
    }

    offer_settings(){
        if (layout === 'eow' || !this.settings || this.idle_offered) return;
        this.idle_offered = true;
        this.send_engine_event({type: "idle"});
    }

    /**
     * A press (or leaving Settings) restarts the rest that offers Settings.
     */
    note_press(group = 'letters'){
        this.last_press_time = this.now();
        this.idle_offered = false;
        this.reset_focus(group);
    }

    /**
     * Plays a bell sound when the user clicks their switch
     */
    play_audio(is_enter){
        if (this.audio_checkbox.checked){
            (is_enter ? this.enter_audio : this.audio).play();
        }
    }

    /**
     * Triggered by a window resize event. Recalculates all the sizes of the widgets for the new screen size.
     */
    displayWindowSize(){

        this.keygrid_canvas.calculate_size();
        this.keygrid.generate_layout();
        this.keygrid.draw_layout();

        this.clockface_canvas.calculate_size();
        this.clockhand_canvas.calculate_size();

        // Everything the word clocks are drawn into has to be resized before
        // update_inline_word_clocks repopulates them. The output canvas (textbox, UNDO and
        // End of Word boxes) sits at the same CSS offset as the word canvases, as in the
        // constructor; screen_height is in canvas pixels, which pushed it off screen.
        var word_canvas_y = this.keygrid_canvas.screen_height / 2 + this.keygrid_canvas.topbar_height;
        this.output_canvas.calculate_size(word_canvas_y);
        this.clockface_canvas_word.calculate_size(word_canvas_y);
        this.clockhand_canvas_word.calculate_size(word_canvas_y);
        if (topLayout) {
            this.clockgrid.generate_layout();
        } else {
            this.clockgrid.clocks = [];
            this.clockgrid.generate_layout();
            this.clockgrid.draw_all_faces();
            this.wordgrid.calculate_size();
            this.eowgrid.calculate_size();
            this.eowgrid.generate_clocks();
        }
        this.textbox.calculate_size();

        if (this.engine_snapshot?.ready){
            this.update_inline_word_clocks();
        } else if (!topLayout) {
            this.wordgrid.draw_box();
            this.eowgrid.draw_box();
        }

        // Sized from the EOW cell bounds, so this must follow clockgrid.generate_layout.
        this.gaussian_plot.calculate_size();
        this.refresh_gaussian_plot();

        if (this.in_info_screen){
            this.info_canvas.calculate_size(0);
            var info_screen_num = this.info_screen.screen_num - 1;

            this.info_screen = new infoscreen.InfoScreen(this, this.info_canvas, info_screen_num);
        }
    }
}
