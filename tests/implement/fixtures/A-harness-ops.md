# A: Harness operations

Scope: decisions P2 to P4 and P6 of `00-PLAN.md`. Measure requests: `measure-requests-A.md`.
Results: `measure-results-p1-A.md`, `-p3-A.md`, `-p5-A.md`, `-p6-A.md` and `-mac-A.md`, and
`tmp/browser-check/window-activation-results.json`. Not run: A-13 and A-20 to A-27. The rows that
rest on no measurement are listed in section 5, "Pinned without a measurement".

## 1. Purpose

Design C pins pointer capture, press and release on two nodes, the scrollbar in classic and in
overlay mode, window activation, IME composition, the clipboard, key repeat and modifier-only keys.
Today's `Harness` cannot send that input (`audit-test-gaps.md`, "Harness today"). This design adds
the operations to the `Harness` of `inca-host`, states the promise of each, names the route into the
`gpui` test platform, and gives each promise one Harness test. It also decides the existing Harness
tests that pin bridge behaviour or reach internals (P6).

Every new operation lives in `crates/inca-host/src/harness*` and is compiled only under
`cfg(any(test, feature = "test-support"))` (`crates/inca-host/src/lib.rs:21-22`). One operation,
`scrollbars`, also needs a setting in `inca-gpui` behind that crate's `test-support` feature
(section 2, "The scrollbar setting"; owner decision of 2026-11-19). No other crate changes.

## 2. Routes into the gpui test platform

The `gpui` dependency is the git tag `v1.24.3` (`Cargo.toml:27`); `third_party/zed` is that tag
(`git log`: "Bump to 1.24.3"). A change in `third_party/zed` would need a `[patch]` of the whole
`gpui` crate, so every route below uses public `gpui` API only.

| Operation | Route | Public API used | Cost |
|---|---|---|---|
| mouse down, up, move | `VisualTestContext::simulate_event` with `MouseDownEvent`, `MouseUpEvent`, `MouseMoveEvent` | `app/test_context.rs:1027` | none |
| scroll with modifiers or lines | `simulate_event(ScrollWheelEvent { delta, modifiers, .. })` | `interactive.rs:522` | none |
| window activation | `Window::activate_window` (`window.rs:6535`), which calls `TestWindow::activate` (`platform/test/window.rs:398`) and `TestPlatform::set_active_window` (`platform/test/platform.rs:295`); the spawned task calls the window's active-status callback, which sets `Window::active` and runs the activation observers (`window.rs:1988-2007`) | `Window::activate_window`, `Window::is_window_active` (`window.rs:2903`) | the callback resets the modifier keys, see "Facts" |
| window deactivation | `VisualTestContext::deactivate_window` (`app/test_context.rs:1034`) | same | acts only while the platform holds this window as active, see HW3 |
| clipboard | `TestAppContext::write_to_clipboard` and `read_from_clipboard` (`app/test_context.rs:381-389`), reached through the `Deref` of `VisualTestContext` (`app/test_context.rs:824`) | same | none |
| modifier-only change | `VisualTestContext::simulate_modifiers_change` (`app/test_context.rs:956`) | same | none |
| key repeat | `Window::dispatch_event` (`window.rs:5503`, the function the platform input callback calls, `window.rs:2030-2037`) with `KeyDownEvent { is_held: true }`, then the text step of `Window::dispatch_keystroke` (`window.rs:5461-5484`) through the IME route below | `Window::dispatch_event`, `Keystroke::with_simulated_ime` (`platform/keystroke.rs:241`) | the text step uses the IME route |
| scrollbar setting | a `gpui` `Global` in `inca-gpui` behind its `test-support` feature, which `Scrollbars::of` returns when set; see "The scrollbar setting" | `App::set_global`, `App::try_global` | one `cfg` branch in `Scrollbars::of`, absent from a release build |
| IME mark, commit, unmark | the platform input handler that the input element registers (`inca-gpui/src/element/input.rs:309-311`) sits in `Window::platform_window`, which is `pub(crate)` (`window.rs:1218`); no public `gpui` call reaches it. The Harness builds the same handler, `inca_gpui::TextInputHandler::new(dispatcher, node, editable)` (`inca-gpui/src/element/input.rs:37`), and calls its `gpui::InputHandler` methods inside `self.cx.update` (section 4) | `gpui::InputHandler` (public trait), `inca_gpui::TextInputHandler` (exported, `inca-gpui/src/lib.rs:9`) | the paint-time registration (`window.handle_input`) is skipped, see "Coverage the IME route leaves" in section 5. The Harness reads `Host.focus` and `build_spec` to find the input, so the re-layout edits this code; the Harness signatures stay |

`PlatformInputHandler` forwards each call to the handler unchanged (`platform.rs:1984-2017`), so
the built handler receives what the platform would send.

### Facts the operations rest on

- A `TestWindow` reports `is_active() == false` (`platform/test/window.rs:407-409`), and
  `Harness::load` activates nothing: `start` calls `cx.activate(true)` on the app
  (`inca-host/src/app.rs:227`), and `TestPlatform::activate` does nothing
  (`platform/test/platform.rs:444`). After `load` the platform has no active window and
  `Window::is_window_active()` is false. The app has seen no activation and no deactivation:
  `FocusRegistry::window_blurred` starts false (`inca-gpui/src/focus.rs:129`).
- `VisualTestContext::deactivate_window` does nothing while the platform holds another active
  window or none (`app/test_context.rs:1034-1040`).
- The active-status callback sets `Window::modifiers` to `platform_window.modifiers()`
  (`window.rs:1993`), and `TestWindow::modifiers` always returns `Modifiers::default()`
  (`platform/test/window.rs:357-359`). The dispatcher then takes that value as its baseline with
  `sync_modifiers(window, true)` (`inca-bridge/src/dispatch/activation.rs:26`,
  `inca-bridge/src/dispatch.rs:180-184`), which fires no key event. `TestWindow` offers no public
  setter for its modifiers, so no Harness route keeps a held modifier across an activation.
- The `buttons` a `mousemove` listener reads comes from the buttons the host holds since its last
  `mousedown` and `mouseup` (`inca-bridge/src/dispatch/fire.rs:56`,
  `inca-bridge/src/dispatch/pointer.rs:136-158`; `mousemove` is no `own_buttons` event,
  `inca-gpui/src/event_sink/spec.rs:62-71`).
- The `pressed_button` of a `MouseMoveEvent` becomes the `buttons` of the move's payload
  (`inca-gpui/src/event_sink.rs:242-248`), which the bridge reads before that override. A move
  with no pressed button has three effects:
  - it clears the pressed path, so `:active` ends (`inca-bridge/src/dispatch/pointer.rs:36-38`,
    `clear_press` at `:130-133`);
  - it ends the bridge's freeze of a thumb drag, which reports hover at the pointer
    (`end_bar_drag`, `inca-bridge/src/dispatch/pointer/bar.rs:44-54`);
  - it ends the element's scrollbar thumb drag (`inca-gpui/src/element/scrollbar/drag.rs:77`,
    `scrollbar/press.rs:142`).

  A move with a pressed button keeps all three.
- `Window::dispatch_event` sets `Window::mouse_position` from a down, up, move or wheel event
  (`window.rs:5530-5560`). The window takes its first position from the platform window
  (`window.rs:1635`), and `TestWindow::mouse_position` always returns `Point::default()`
  (`platform/test/window.rs:353-355`). The active-status callback calls `bounds_changed`
  (`window.rs:2001`), which reads that position again (`window.rs:2783`). So
  `Window::mouse_position()` is `(0, 0)` after `load` and after every activation and
  deactivation, whatever the last move was.
- The host fires `mousemove` for a move to the position the pointer already has
  (`repeated_mousemove_at_one_position_reports_zero_movement`,
  `inca-bridge/tests/event_dispatch/hover.rs:290-312`: three moves to x 5, 10 and 10 log the
  `movementX` of the last `mousemove` as `[0, 5, 0]`, so the third move fires one). `mouse_down`
  and `mouse_up` must not send such a move on their own: a press or release adds no `mousemove`
  (A-5 step 1, step 4). Chromium dispatches a `mousemove` for each move to the same point that
  the driver sends (A-5 step 2; A-12, CDP and Playwright). A
  real mouse sends no such move (A-12). B's row H6b pins the app's answer through `hover`, and
  the bridge test above pins it in the crate. Row HP10 pins the Harness promise only.
- The test platform answers `should_auto_hide_scrollbars() == false`
  (`platform/test/platform.rs:671-673`), and each render takes the bar mode from it
  (`Scrollbars::of`, `inca-gpui/src/element/scrollbar.rs:65-69`, called at
  `inca-host/src/app.rs:115`, the one production caller). The bars of a Harness test are the
  classic 15 px gutter (`scrollbar.rs:22`) on Linux and on macOS alike until the test calls
  `scrollbars` (3.6). The test platform has no setter for that answer, so `scrollbars` goes
  through the setting below.

### The scrollbar setting

`Scrollbars::of(cx)` (`inca-gpui/src/element/scrollbar.rs:65-69`) returns
`Self::from_auto_hide(cx.should_auto_hide_scrollbars())`. `HostedApp::render` reads it once per
render and passes it as `mode` to `build_element_with_events` and `node_gutter`
(`inca-host/src/app.rs:115-128`). The overlay mode is the macOS default: no strip
(`gutter_of`, `scrollbar.rs:74-83`), a thumb shown on scroll and hidden after `HIDE_DELAY`
(`scrollbar.rs:38`, `scrollbar/view.rs:73-87`), a press zone only while shown (`hit_rects`,
`scrollbar.rs:274-292`). A change of mode between two renders shows the thumb
(`scrollbar/view.rs:157-163`).

- `inca-gpui`, `crates/inca-gpui/src/element/scrollbar.rs`, all under
  `#[cfg(feature = "test-support")]`: a private `struct ScrollbarsSetting(Scrollbars)` with
  `impl gpui::Global`, and `pub fn Scrollbars::set_for_tests(cx: &mut App, mode: Scrollbars)`,
  which sets it. `Scrollbars::of` returns the stored mode when `cx.try_global` finds one. The
  crate already reads its globals this way (`ControlClick`,
  `inca-gpui/src/element/pointer.rs:49-52`).
  `Scrollbars` is exported already (`inca-gpui/src/lib.rs:9`), so no export line changes.
- `crates/inca-gpui/Cargo.toml:28-29`: the feature stays `test-support = []`. Its comment
  ("Exposes registry internals that a dependent crate's tests read.") names the scrollbar setting
  too.
- `crates/inca-host/Cargo.toml:36`:
  `test-support = ["gpui/test-support", "inca-gpui/test-support"]`.
- `crates/inca-host/Cargo.toml`, `[dev-dependencies]` (line 40): a line
  `inca-gpui = { path = "../inca-gpui", features = ["test-support"] }`, as for `gpui` (line 44)
  and `inca-bridge` (line 46). `cargo test -p inca-host` compiles the Harness under `cfg(test)`
  with no crate feature (`lib.rs:21`). The dev-dependency `inca-bridge` with `test-support` turns
  `inca-gpui/test-support` on today (`crates/inca-bridge/Cargo.toml:31`); the explicit line keeps
  the Harness from resting on that.
- `crates/inca-host/src/harness.rs`: `pub use inca_gpui::Scrollbars;` and the operation. A test
  names the mode as `inca_host::harness::Scrollbars` and imports no `inca-gpui` item (P2).

Release builds compile none of it. The workspace uses resolver 3 (`Cargo.toml:7`), so the features
of a dev-dependency reach test builds only. The normal dependencies of `inca-host` name
`inca-bridge` and `inca-gpui` with no feature (`crates/inca-host/Cargo.toml:24-25`), and
`inca-bridge` names `inca-gpui` with none (`crates/inca-bridge/Cargo.toml:23`). The features that
enable `inca-gpui/test-support` are `inca-bridge/test-support` (`crates/inca-bridge/Cargo.toml:31`)
and `inca-host/test-support`. The first is turned on by dev-dependencies alone
(`crates/inca-bridge/Cargo.toml:40`, `crates/inca-host/Cargo.toml:46`), the second by
`tests/Cargo.toml:21` alone, a dev-dependency too. The builds of the host binary turn on neither:
`cargo build --release --locked -p inca-host` (`.github/workflows/cd.yml:202`), `cargo build -p
inca-host` (`.github/workflows/ci.yml:292`) and `cargo build -p inca-host --features automation`
(`ci.yml:428`, `:507`; `automation = []`, `crates/inca-host/Cargo.toml:38`). `cargo test
--workspace` (`ci.yml:289`) and `cargo clippy -p inca-tests -p inca-host --all-targets`
(`ci.yml:413`) compile the setting; both are test builds, and with no stored mode `Scrollbars::of`
answers as today. P8 holds: every production line of the change sits behind a `test-support`
feature.

Changes outside a `test-support` feature, each keeping the behaviour (P8):

- `crates/inca-host/Cargo.toml`, the `inca-gpui` line of `[dev-dependencies]`: a dev-dependency
  reaches test builds only (resolver 3, above), so no build of the host binary changes.
- `crates/inca-gpui/Cargo.toml`, the comment of `test-support`: a comment, no code.
- `crates/inca-host/src/tests.rs`, `eval_string`: the module compiles under `cfg(test)` alone
  (`crates/inca-host/src/lib.rs:18-19`).
- `KEYED` made `pub(super)` in the test module of `harness.rs`: test code, compiled under
  `cfg(test)` alone.

The overlay logic itself keeps its `inca-gpui` unit tests, which pass the mode as an argument
(`BarScene` and `Probe`, `inca-gpui/src/tests.rs`; `overlay` at `scrollbar/press.rs:185`,
`hidden_overlay` at `scrollbar/drag.rs:417`, `an_overlay_thumb_shows_at_the_first_draw` at
`scrollbar/view.rs:300`). The path from the platform value through `Scrollbars::of` and
`HostedApp::render` to the layout is pinned by HB1 and HB2 (section 5), and C's group OV pins
what an app sees of the overlay bars.

### A scrollbar point

The snapshot bounds of a scroll container are its border box, gutter included: the snapshot reads
the `debug_selector` div (`inca-host/src/harness/pointer.rs:104-110`,
`inca-gpui/src/element/build.rs:54`), the same div that tracks the scroll handle
(`inca-gpui/src/element/wheel.rs:115`), and the bars are laid out in `handle.bounds()`
(`inca-gpui/src/element/scrollbar/view.rs:148-150`).

For a container with no border, scrolled to 0, with a classic vertical bar, a point on the thumb
is `(right - 8, top + 10)` of its snapshot bounds. The thumb spans the strip from `right - 12` to
`right - 3` (`scrollbar.rs:22-25`, `scrollbar.rs:159`, `scrollbar.rs:170-171`) and starts 3 px
below the top (`scrollbar.rs:27`, `scrollbar.rs:160`) with a length of at least 17
(`scrollbar.rs:29`, `scrollbar.rs:163-166`), so `top + 10` lies on it. A press anywhere across the
strip at that height starts a drag (`thumb_zone`, `scrollbar.rs:239-240`). The `gpui` tests use
the same point for a 100x100 container (`scrollbar/drag.rs:119-120`). No Harness operation
computes it: a test reads the snapshot bounds. C's scrollbar rows (gap 4 of
`audit-test-gaps.md`, C section "SB") use this rule through C's `inset` helper; A's rows HP5, HP7
and HP8 use it inline.

## 3. Specification

Every operation below settles the app before it returns (the `Harness` doc,
`harness.rs:20-24`), except `set_clipboard` and `clipboard`, which change no app state. A point is
in window coordinates, logical pixels. A test takes a point from `Bounds::center()` of a snapshot
node (`snapshot.rs:26-34`) or from its bounds.

### 3.1 Pointer (`harness/pointer.rs`)

```rust
pub fn move_to(&mut self, at: Point<Pixels>, pressed: Option<MouseButton>, modifiers: Modifiers);
pub fn mouse_down(&mut self, at: Point<Pixels>, button: MouseButton, modifiers: Modifiers);
pub fn mouse_up(&mut self, at: Point<Pixels>, button: MouseButton, modifiers: Modifiers);
```

- `move_to`: moves the pointer to `at` with `modifiers` down, as one `MouseMoveEvent`, on every
  call, also when the pointer is already at `at`. `pressed` is the button the platform reports
  held during the move. With `None` the move ends the `:active` state of a held press, the
  bridge's freeze of a thumb drag and the thumb drag itself; with `Some` all three go on
  (section 2). The `buttons` a listener reads is the host's own record of the presses (section
  2), so `pressed` does not change it. The events the app fires for the move (`mousemove`,
  `mouseenter`, `mouseleave`) are the host's dispatch. The Harness promises the platform event
  only.
- `mouse_down`: when the pointer is not at `at` (`Window::mouse_position() != at`), one
  `MouseMoveEvent` to `at` with no pressed button and `modifiers`, also while a button is held
  from an earlier `mouse_down`. That move ends the `:active` state and the thumb drag of the held
  press (section 2). A chorded press at a new point calls `move_to(at, Some(held), ..)` first, so
  `mouse_down` sends no move. Then one `MouseDownEvent` of `button` at `at`, with `click_count`
  1 and `first_mouse` false. It releases nothing. A press that a double click needs is
  `click_with(.., 2)`.
- The position check reads `Window::mouse_position()`, which is `(0, 0)` after `load`,
  `activate_window` and `deactivate_window` (section 2). A `mouse_down` or `mouse_up` at `(0, 0)`
  then sends no move, so the app sees the press with no `mousemove` before it. After an
  activation a press at the point of the last move sends a move again. HP13 pins the position
  after `load` and HP14 the position after an activation.
- `mouse_up`: when the pointer is not at `at`, one `MouseMoveEvent` to `at` with `button` pressed
  and `modifiers`. Then one `MouseUpEvent` of `button` at `at` with `click_count` 1. After a
  recorded press the host gives the `mouseup` the click count of that press (`with_press_count`,
  `inca-gpui/src/element/pointer/tracker.rs:15-22`, `:46`), so this value reaches no listener
  then.
- `mouse_up` expects an earlier `mouse_down` of `button`. It does not check. C's row PR-9 pins the
  app's answer to a release with no press.
- Errors: none. No operation panics, since a point needs no node.
- `click`, `click_with`, `hover` and `unhover` keep their behaviour.

### 3.2 Wheel (`harness/pointer.rs`)

```rust
pub fn scroll_with(&mut self, id: NodeId, delta: ScrollDelta, modifiers: Modifiers);
```

- One `ScrollWheelEvent` of `delta` (`ScrollDelta::Pixels` or `ScrollDelta::Lines`) with
  `modifiers`, at the center of `id` located as in `click`, touch phase `Moved`. A negative `y`
  scrolls down, as for `scroll`. A line delta reaches the app as a line delta (`deltaMode` 1).
  `scroll(id, dx, dy)` stays as it is.
- Panics under the same conditions as `click`.

### 3.3 Window activation (`harness.rs`)

```rust
pub fn activate_window(&mut self);
pub fn deactivate_window(&mut self);
```

- `activate_window`: the platform reports the window active (route above). The app's activation
  observer runs (`inca-host/src/app.rs:213-216`) with `is_window_active()` true.
  - Panics with "the window is already active" when `is_window_active()` is true.
  - The window of `load` is inactive at the platform (section 2), so a test calls
    `activate_window` before `deactivate_window`. The first `activate_window` is the window
    gaining OS focus: the app sees what it sees for any activation.
- `deactivate_window`: the platform reports the window inactive. The observer runs with
  `is_window_active()` false.
  - Panics with "the window is not active" when `is_window_active()` is false. Without this guard
    the gpui call does nothing and a test after it would pass for the wrong reason.
- Both report no modifier key held from then on (section 2). A modifier set by `set_modifiers`,
  `move_to`, `mouse_down` or `mouse_up` before the call is gone, and the app sees no `keyup` for
  it. A test of the activation branch "the modifier keys are re-read" (audit gap 1) can therefore
  hold no modifier at the activation.
- Gap: `window_activated` takes the modifier keys the platform reports as the new baseline with no
  key event (`inca-bridge/src/dispatch/activation.rs:26`, `dispatch.rs:180-184`). HW5 and HW6 pin
  the arm where the platform reports none. The arm where the platform reports a held key (Command
  held through Cmd+Tab on macOS, `measure-results-mac-A.md` logs `keydown@f Meta` before the
  blur) has no route: `TestWindow::modifiers` returns `Modifiers::default()`
  (`platform/test/window.rs:357-359`) and has no setter. A change that fires a `keydown` for a
  modifier the platform reports held at an activation passes every test. Commit 6 files this
  BACKLOG fact (section 8): "The modifier keys an activation finds held become the baseline with
  no key event. No test reaches a held key: the `gpui` test platform reports none. Nearest tests:
  `activate_window_reports_no_modifier_key_held`, `deactivate_window_reports_no_modifier_key_held`."
  A-22 tells whether Chromium fires a key event there; the fact names no browser value until it
  is run. The arm is listed under "Not pinnable today" (section 5).

### 3.4 Keys (`harness.rs`)

```rust
pub fn key_repeat(&mut self, keys: &str);
pub fn set_modifiers(&mut self, modifiers: Modifiers);
```

- `key_repeat`: for each space-separated keystroke, the same steps as `keystrokes` with the key
  marked as held by the platform (`KeyDownEvent::is_held` true): the key-down event, then, when it
  was not stopped and the keystroke carries text (`with_simulated_ime`), that text goes to the
  focused `input` through its input handler, as in `dispatch_keystroke`. A key-down that a
  listener cancels sends no text, and a keystroke with no text (`escape`) sends none. No key-up
  is sent. Panics when a keystroke does not parse (message of `Keystroke::parse`,
  `InvalidKeystrokeError`).
- The text step follows the paint-time registration. The input element registers a handler for a
  focused `input`, editable or `readonly`, with its `editable` flag
  (`inca-gpui/src/element/input.rs:309-311`), and nothing else registers one. So the text goes to
  a focused `input` of either kind, and the bridge decides what a `readonly` one does with it
  (`inca-bridge/src/dispatch/input/edit.rs:58-69`). With no focused node, or a focused node that
  is no `input`, the text step sends nothing and does not panic, as `dispatch_keystroke` sends
  nothing when no handler is registered (`window.rs:5475-5483`). HK1 (a focused `div`) and HK8 (a
  `readonly` input) pin the two branches. No focus takes the branch of the `div`.
- `set_modifiers`: the platform reports `modifiers` as the modifier keys held now
  (`ModifiersChangedEvent`, caps lock off), until the next activation or deactivation (3.3).
  `Modifiers::none()` reports every key released. It sends no key event of its own.

### 3.5 Text input (`harness/text.rs`, new)

```rust
pub fn ime_mark(&mut self, text: &str);
pub fn ime_commit(&mut self, text: &str);
pub fn ime_unmark(&mut self);
pub fn set_clipboard(&mut self, text: &str);
pub fn clipboard(&mut self) -> Option<String>;
```

- The IME operations act on the focused node (`Host.focus.focused_node`) when it is an `input`
  that accepts text (`ElementTag::Input { editable: true }` of `build_spec`,
  `inca-node/src/spec.rs:36-47`; the input element answers `accepts_text_input` with the same
  value, `inca-gpui/src/element/input.rs:157-163`). Otherwise each panics with "no focused editable
  input". A platform input method does not engage for a field that accepts no text, so the
  Harness sends nothing there either. A-14 (chromium): a composition on a focused `readonly` input
  fires no event and leaves the value empty; a `disabled` input takes no focus.
- `ime_mark`: the input method sets the composition to `text`
  (`replace_and_mark_text_in_range(None, text, Some(n..n))`, `n` the UTF-16 length of `text`). It
  replaces the current composition, or the selection when there is none, and leaves the caret at
  the end of `text`.
- `ime_commit`: the input method inserts `text` in place of the composition, which ends it
  (`replace_text_in_range(None, text)`). With no composition it replaces the selection.
- `ime_unmark`: the input method ends the composition and keeps its text (`unmark_text`).
- The IME operations send no key event. A test that needs the key-down of a composing key sends it
  with `keystrokes` first.
- `set_clipboard`: replaces the platform clipboard with the plain text `text`.
- `clipboard`: the text on the platform clipboard, `None` when it is empty or holds no text.

### 3.6 Scrollbars (`harness.rs`)

```rust
pub use inca_gpui::Scrollbars;

pub fn scrollbars(&mut self, mode: Scrollbars);
```

- `scrollbars`: every render after the call takes `mode` as the platform's scrollbar setting, until
  the next call. The call settles, so the frame it returns after is drawn in `mode`.
- With `Scrollbars::Overlay` a `scroll` axis reserves no strip. The `clientWidth` of a borderless
  container that scrolls on `y` equals its box width (HB1). How the overlay thumb shows and
  hides is `inca-gpui` behaviour (`scrollbar/view.rs:73-87`, `:157-163`), which the Harness does
  not promise; C's OV-2 to OV-5 pin what an app sees of it.
- With `Scrollbars::Classic` a `scroll` axis reserves the 15 px strip, the answer of the test
  platform.
- The setting lives in the app of the test (a `gpui` global, section 2), so it ends with the
  test's `TestAppContext`.
- Errors: none. The call does not panic.
- Decision of the owner (2026-11-19): the overlay scrollbars are not left to the `inca-gpui` tests
  alone. The Harness gets `scrollbars(mode)` through the setting of section 2, HB1 and HB2 pin it,
  and C's group OV pins the overlay bars an app sees. No BACKLOG entry is filed for them.

## 4. Implementation approach

- `harness/pointer.rs` holds the pointer and wheel operations. `move_to` sends
  `simulate_mouse_move(at, pressed, modifiers)` and settles. `mouse_down` and `mouse_up` read the
  position with `self.cx.update(|window, _| window.mouse_position())`, call `move_to` when it
  differs from `at`, then `simulate_event` and settle once more.
- `harness.rs` holds `activate_window`, `deactivate_window`, `key_repeat` and `set_modifiers`, next
  to `keystrokes` and `key_up`. A sample of `activate_window`:

  ```rust
  let active = self.cx.update(|window, _| window.is_window_active());
  assert!(!active, "the window is already active");
  self.cx.update(|window, _| window.activate_window());
  self.cx.run_until_parked();
  self.settle();
  ```

  `key_repeat` clones the dispatcher out of `self.window.update` first, then runs
  `window.dispatch_event(PlatformInput::KeyDown(..), cx)` inside `self.cx.update(|window, cx| ..)`,
  reads `DispatchEventResult::propagate`, and passes the text to the input handler of
  `focused_input` (below) when it returns a node, with that node's `editable` flag. The IME
  operations call their handler the same way. No call into the window holds the `HostedApp`
  lease, as with a platform event (`simulate_event`, `app/test_context.rs:1026-1029`). `settle`
  holds the lease (`harness.rs:108-122`); it calls the dispatcher alone and sends no platform
  input.
- `harness/text.rs` (new module, declared beside `mod pointer;` at `harness.rs:34`) holds the IME
  and clipboard operations and one `pub(super)` helper, `focused_input`, which returns
  `Some((node, editable))` when the focused node is an `input` and `None` otherwise. The IME
  operations panic on `None` and on `editable` false. They build
  `TextInputHandler::new(dispatcher, node, editable)` from the cloned dispatcher and call the
  `gpui::InputHandler` method inside `self.cx.update`, then `run_until_parked` and settle.
  `focused_input` reads `Harness::host` (`harness.rs:28`).
  `EventDispatcher` is `Clone` and implements `EventSink` (`inca-bridge/src/dispatch.rs:52`,
  `inca-bridge/src/dispatch/sink.rs:13`).
- The clipboard operations call `self.cx.write_to_clipboard(ClipboardItem::new_string(..))` and
  `self.cx.read_from_clipboard().and_then(|item| item.text())`.
- `crates/inca-host/src/tests.rs` gains `eval_string(h, code) -> String` beside `eval_f64`
  (`tests.rs:312-318`), for the tests that read an input value. It lands with its first user,
  commit 7.
- `harness.rs` holds `scrollbars`, next to `activate_window`: `self.cx.update(|_, cx|
  Scrollbars::set_for_tests(cx, mode))`, then `settle`. `settle` draws the window
  (`harness.rs:121`), and that draw runs `HostedApp::render`, which reads the new mode. The
  `inca-gpui` and `Cargo.toml` lines are in section 2, "The scrollbar setting".
- Each new public function carries rustdoc in the voice of `click_with` (what it sends, what it
  requires, `# Panics`).

## 5. Test viewpoints: new operations

All tests are inline `#[gpui::test]` tests in the file of the operation. Fixtures are
`__inca_native__` scripts loaded with `load_listening`, which defines `listen(node, type, key)`
for the callback `cb[key]` (`tests.rs:324-337`), laid out as the neighbouring `KEYED`
(`harness.rs:308-324`). `log(&h)` reads `globalThis.log.join(',')` (`tests.rs:339-348`).
"Mutation" names the change the test must fail on, where the test may be vacuous. The source of
each expectation is the standard or a measure request of `measure-requests-A.md`. Every row id of
this design starts with `H` (Harness), so it differs from the row ids of B and C.

### Fixtures

- `POINTED` (pointer.rs): a 100x50 `box` at the root; `cb[0]` pushes
  `${e.type}:${e.button}:${e.buttons}:${e.shiftKey}` and is listened for `mousemove`, `mousedown`
  and `mouseup` on `box`.
- `COUNTED` (pointer.rs): `POINTED` with `cb[0]` pushing `${e.type}:${e.detail}`, listened for
  `mousedown` only.
- `THUMBED` (pointer.rs): a 100x100 `box` at the root with `overflow_x: 'hidden'` and
  `overflow_y: 'scroll'`, holding a 300x300 `inner`, held in `globalThis.inner`. The geometry of
  `Y_SCROLL` in `nested_bar_tree` of the `gpui` tests (`scrollbar/press.rs:171`,
  `inca-gpui/src/tests.rs:347-357`, thumb at y 3 to 34 by `scrollbar/drag.rs:119`). `t` below is
  the thumb point of section 2, `(right - 8, top + 10)` of `box`, and `t + 20` is 20 px below it
  on the strip. `y_inner` reads `inner`'s `bounds.y` from the snapshot.
- `SCROLLER` (harness.rs, existing at `harness.rs:174-189`) gains `globalThis.inner = inner`,
  `globalThis.log = []`, and `cb[0]` pushing `${e.deltaX}:${e.deltaY}`, listened for `wheel` on the
  container. The `listen` call throws under a plain `Harness::load`, so HS1 and HS2, its only
  users (`harness.rs:201`, `:212`), load it with `load_listening` (`tests.rs:335-337`).
- `WHEELED` (pointer.rs): a 100x50 scrollable `box` holding a 100x200 child; `cb[0]` pushes
  `${e.deltaY > 0}:${e.ctrlKey}:${e.deltaMode}` and is listened for `wheel` on `box`.
- `WINDOWED` (harness.rs): `cb[0]` pushes the type and is listened for `focus` and `blur` on
  `n.windowTargetId()`.
- `REPEATED` (harness.rs): `KEYED` with `cb[0]` pushing `${e.type}:${e.key}:${e.repeat}`.
- `FIELD` (text.rs): a 100x20 `input` at the root, focused with `n.focusNode`, held in
  `globalThis.field`; `cb[0]` pushes `${e.type}:${e.data}` for `keydown`, `compositionupdate` and
  `compositionend`. The `keydown` line lets HI1 see a key event the IME operations must not send.
  A sample:

  ```rust
  const FIELD: &str = r"
          const n = __inca_native__;
          const field = n.createNode('input');
          n.setStyle(field, 'width', 100);
          n.setStyle(field, 'height', 20);
          n.appendChild(n.rootNodeId(), field);
          globalThis.field = field;
          globalThis.log = [];
          globalThis.cb = {
              0: (e) => {
                  globalThis.log.push(`${e.type}:${e.data}`);
              },
          };
          listen(field, 'keydown', 0);
          listen(field, 'compositionupdate', 0);
          listen(field, 'compositionend', 0);
          n.focusNode(field);
      ";
  ```

- `CANCELED` (text.rs): appended after the last line of `FIELD`, where `globalThis.cb` exists:
  `globalThis.cb[1] = (e) => e.preventDefault();`, then `listen(field, 'keydown', 1);`.
- `LOCKED` (text.rs): appended to `FIELD`: `n.setAttribute(field, 'readonly', '');`. The host reads
  the attribute's presence (`inca-node/src/spec.rs:324`).
- `ABC` (text.rs): appended to `FIELD`; `n.setInputValue(field, 'abc')`. A test then selects the
  value with `keystrokes("secondary-a")`.
- `BARRED` (harness.rs): a 100x100 `box` at the root with `overflow_y: 'scroll'` and no border,
  holding an 80x300 `inner`; `globalThis.box = box`. Loaded with `Harness::load` (no listener).
  `client` below is `eval_f64(h, "__inca_native__.nodeHandle(globalThis.box)[0].clientWidth")`,
  the `clientWidth` an app reads (`inca-bridge/src/bindings/members/layout/boxes.rs:35-37`: the
  width less the borders and the recorded gutter). Bridge tests read a node handle the same way
  (`inca-bridge/src/dispatch/pointer.rs:572`).

`c` below is the center of `box` from the snapshot; `c + 10` is 10 px to its right, inside `box`.
`value` is `eval_string(h, "__inca_native__.inputValue(globalThis.field)")`.

### Pointer

| Row | Test | Steps | Expectation | Source | Mutation |
|---|---|---|---|---|---|
| HP1 | `mouse_down_from_elsewhere_moves_then_presses` | `POINTED`, `mouse_down(c, Left, none)` | log `mousemove:0:0:false,mousedown:0:1:false` | UI Events `buttons`; A-5 | drop the move; send a release too |
| HP2 | `mouse_down_at_the_pointer_sends_no_move` | `POINTED`, `move_to(c, None, none)`, `mouse_down(c, Left, none)` | log `mousemove:0:0:false,mousedown:0:1:false` | A-5 step 1 | `mouse_down` moves without the position check |
| HP3 | `mouse_down_passes_its_button_and_modifiers` | `POINTED`, `mouse_down(c, Right, shift)` | log `mousemove:0:0:true,mousedown:2:2:true` | UI Events `button`, `buttons`; A-5 step 4 | pass `Left` or `none` |
| HP4 | `mouse_up_releases_the_button` | `POINTED`, `mouse_down(c, Left, none)`, `mouse_up(c, Left, none)` | log `mousemove:0:0:false,mousedown:0:1:false,mouseup:0:0:false` | UI Events | `mouse_up` sends nothing |
| HP5 | `mouse_up_elsewhere_moves_with_the_button_pressed` | `THUMBED`, `mouse_down(t, Left, none)`, `mouse_up(t + 20, Left, none)` | `y_inner` is less than before the steps | C-16 (a held thumb drag scrolls); A-15 step 1 | the move of `mouse_up` carries `None`: the drag ends, `y_inner` stays |
| HP6 | `mouse_up_passes_its_button_and_modifiers` | `POINTED`, `mouse_down(c, Right, shift)`, `mouse_up(c, Right, shift)` | log `mousemove:0:0:true,mousedown:2:2:true,mouseup:2:0:true` | A-5 step 4 | pass `Left` or `none` to the release |
| HP7 | `move_to_with_a_pressed_button_drags_the_thumb` | `THUMBED`, `mouse_down(t, Left, none)`, `move_to(t + 20, Some(Left), none)` | `y_inner` is less than before the steps | C-16; A-15 step 1 | `move_to` drops `pressed`: the drag ends, `y_inner` stays |
| HP8 | `mouse_down_elsewhere_moves_with_no_button_pressed` | `THUMBED`, `mouse_down(t, Left, none)`, `mouse_down(t + 20, Right, none)` | `y_inner` is the value before the steps | promise (the right press on the thumb during a left drag is not measured, A-24); A-15 step 2 backs the move with no button held, which ends a thumb drag | the move of `mouse_down` carries `Some(Left)`: the drag goes on, `y_inner` moves |
| HP9 | `move_to_passes_its_modifiers` | `POINTED`, `move_to(c, None, shift)` | log `mousemove:0:0:true` | UI Events `shiftKey`; A-18 | drop `modifiers` |
| HP10 | `move_to_the_same_point_moves_again` | `POINTED`, `move_to(c, None, none)`, `move_to(c, None, none)` | log `mousemove:0:0:false,mousemove:0:0:false` | promise (section 2: A-5 step 2 and A-12 show the driver's same-point move, no browser rule) | `move_to` skips a move to the pointer's position |
| HP11 | `mouse_down_sends_a_single_click` | `COUNTED`, `mouse_down(c, Left, none)` | log `mousedown:1` | UI Events `detail` (the current click count, 1 for a first press); A-17 | send `click_count` 2: `mousedown:2` |
| HP12 | `mouse_up_elsewhere_moves_with_its_modifiers` | `POINTED`, `mouse_down(c, Left, none)`, `mouse_up(c + 10, Left, shift)` | log `mousemove:0:0:false,mousedown:0:1:false,mousemove:0:1:true,mouseup:0:0:true` | UI Events `buttons`, `shiftKey`; A-5 steps 3 and 4; A-18 | the move of `mouse_up` drops `modifiers`: `mousemove:0:1:false` |
| HP13 | `mouse_down_at_the_start_point_sends_no_move` | `POINTED`, assert the snapshot origin of `box` is `(0, 0)`, `mouse_down(Point::default(), Left, none)` | log `mousedown:0:1:false` | promise (3.1); A-23 | the Harness keeps its own position, unset after `load`, and moves when it is unset: `mousemove:0:0:false` is added |
| HP14 | `mouse_down_after_an_activation_moves_again` | `POINTED`, `move_to(c, None, none)`, `activate_window()`, `mouse_down(c, Left, none)` | log `mousemove:0:0:false,mousemove:0:0:false,mousedown:0:1:false` | promise (3.1; `window.rs:2001`, `:2783`, `platform/test/window.rs:353-355`) | the Harness keeps its own last position: the second `mousemove` is missing |

The whole log is asserted with `assert_eq!` in every log row. The thumb rows assert the direction
of the move only: the distance is the host's thumb geometry, which C pins (gap 4). A-5 confirms
HP1 to HP4 and HP6 (`measure-results-p1-A.md`, A-5). A-18 confirms HP9: a move with Shift held
logs `shiftKey` true (`measure-results-p5-A.md`). C-16 confirms that a held thumb drag scrolls the
content in chromium. A-15 (chromium, classic 15 px bar) confirms HP5 and HP7 (`scrollTop` 134
after a 20 px held move) and HP8 (`scrollTop` stays 0 after a move with no button, and after a
later held move). A-17 confirms HP11 (`mousedown:1`). HP10 pins the promise "one event on every
call", which HP2's mutation relies on. Its source is the promise alone (section 2, A-12). HP12's
move line joins two A-5 facts: a move with the left button held logs `buttons` 1 (step 3), and a
held Shift reaches each line (step 4). A-18 confirms the two together: `mousemove:0:1:true`, then
`mouseup:0:0:true`. HP14 pins the position the test platform reports after an activation. The
activation fires no mouse event of its own (`inca-bridge/src/dispatch/activation.rs:25-51`), so
the second `mousemove` is the move of `mouse_down`. HP14 lands with `activate_window` (commit 6).

### Wheel

| Row | Test | Steps | Expectation | Source | Mutation |
|---|---|---|---|---|---|
| HS3 | `scroll_with_passes_its_delta_and_modifiers` | `WHEELED`, `scroll_with(box, Lines(0, -2), control)` | log `true:true:1` | UI Events `deltaY` sign, `DOM_DELTA_LINE` is 1; A-2 step 2 | send no modifiers; send a zero delta; send a pixel delta (`deltaMode` 0) |

A-2 step 2 confirms `true:true` for a downward pixel wheel with Control, with no page zoom. No
driver sends a line delta (A-11: CDP `mouseWheel` ignores `deltaMode` and reports 0), so the `1`
of HS3 rests on UI Events alone. `deltaMode` 1 for a line delta is the UI Events constant
`DOM_DELTA_LINE`, and the host sets it (`inca-gpui/src/event_sink.rs:258`). UI Events defines
`DOM_DELTA_LINE` as the mode of a delta in lines, so HS3 keeps the field. UI Events leaves the
unit of a wheel notch to the user agent, and that unit is the platform's choice of `ScrollDelta`,
which HS3 does not reach: `scroll_with` passes the delta the test gives. A-20 (the `deltaMode`
Chromium reports for a real notch) is not run. It decides a BACKLOG fact only. The pixel size of
a line differs from the browser's, and BACKLOG B-084 holds that difference as its record, so no
row pins it (P3). C's WH-2 pins the direction of a line wheel (decision Q2 of 2026-11-19). HS3
pins the `scroll_with` promise alone. A-2
step 3 is for C: Shift does not swap the axis (`deltaX` 0). Rows HS1 and HS2 are the rewritten
tests of section 6.

### Window activation

| Row | Test | Steps | Expectation | Source | Mutation |
|---|---|---|---|---|---|
| HW1 | `activate_window_reports_the_window_active` | `WINDOWED`, `activate_window()` | log `focus` | `tmp/browser-check/window-activation-results.json` (`activateNothingFocused`) | make `activate_window` a no-op past the guard |
| HW2 | `deactivate_window_reports_the_window_inactive` | `WINDOWED`, `activate_window()`, `deactivate_window()` | log `focus,blur` | `tmp/browser-check/window-activation-results.json` (`deactivateNothingFocused`) | make `deactivate_window` a no-op past the guard |
| HW3 | `deactivate_window_panics_on_an_inactive_window` | `deactivate_window()` after `load` | panics, "the window is not active" | promise | drop the guard |
| HW4 | `activate_window_panics_on_an_active_window` | `activate_window()` twice | panics, "the window is already active" | promise | drop the guard |
| HW5 | `activate_window_reports_no_modifier_key_held` | `REPEATED`, `set_modifiers(shift)`, `activate_window()`, `set_modifiers(none)` | log `keydown:Shift:false` | promise (3.3; `platform/test/window.rs:357-359`) | `activate_window` sends the held modifiers again after the activation: log `keydown:Shift:false,keydown:Shift:false,keyup:Shift:false` |
| HW6 | `deactivate_window_reports_no_modifier_key_held` | `REPEATED`, `activate_window()`, `set_modifiers(shift)`, `deactivate_window()`, `set_modifiers(none)` | log `keydown:Shift:false` | promise (3.3) | `window_activated` re-reads the modifier keys only when `active` (`activation.rs:26`): `keyup:Shift:false` is added |
| HW7 | `activate_window_refocuses_the_focused_node` | a focused `box` with `focus` and `focusin` listeners, `activate_window()` | log `focus,focusin,focus,focusin` | host value (A-1 measures the window `focus` only, so the node events are pinned without a measurement) | drop the `FocusTransition::window_activation` dispatch in `window_activated` (`activation.rs:42-47`): the second `focus,focusin` is missing |

A-1: headless Playwright keeps every page focused, so the round measured nothing. The headed
Chromium run under Xvfb (`tmp/browser-check/window-activation-results.json`) gives
`window:focus@window` on activation and `window:blur@window` on deactivation with nothing focused,
which confirms HW1 and HW2. Mac Chrome (`measure-results-mac-A.md`) and Linux headed Chromium
under a window manager (`measure-results-p6-A.md`) give `blur@window` at deactivation and
`focus@window` at activation with a focused input, after and before the input's own event. HW5
and HW6 pin the Harness promise only: the app sees no key event at the activation or the
deactivation. `window_activated` re-reads the modifier keys for both
(`inca-bridge/src/dispatch/activation.rs:26`), and HW5 and HW6 pin one arm each. HW6 also pins
the host value for a modifier released while the window is inactive: no `keyup` fires. A-21 asks
the browser value, is not run, and HW6 is listed under "Pinned without a measurement". A key held
across an activation has no Harness route and is listed under "Not pinnable today"; A-22 asks the
browser value. A depends on no answer to either.

### Keys

| Row | Test | Steps | Expectation | Source | Mutation |
|---|---|---|---|---|---|
| HK1 | `key_repeat_marks_each_key_as_a_repeat` | `REPEATED`, `key_repeat("a")` | log `keydown:a:true` | UI Events `repeat`; A-3 | (1) `is_held` false: `keydown:a:false`. (2) the text step panics when no `input` is focused: the test fails |
| HK2 | `key_repeat_types_into_the_focused_input` | `FIELD`, `key_repeat("a")` | `value` is `a` | A-3 | drop the text step |
| HK3 | `key_repeat_panics_on_an_unparseable_key` | `key_repeat("a-b")` | panics, `InvalidKeystrokeError` | promise | parse leniently |
| HK4 | `set_modifiers_reports_the_held_modifier_keys` | `REPEATED`, `set_modifiers(shift)` | log `keydown:Shift:false` | UI Events key value `Shift`; A-9 | send `none` |
| HK5 | `set_modifiers_none_releases_the_held_keys` | `REPEATED`, `set_modifiers(shift)`, `set_modifiers(none)` | log `keydown:Shift:false,keyup:Shift:false` | UI Events; A-9 | `set_modifiers` skips `Modifiers::none()` |
| HK6 | `key_repeat_sends_no_text_after_a_canceled_keydown` | `FIELD` and `CANCELED`, `key_repeat("a")` | `value` is empty | UI Events, `keydown` default action; A-10 step 1 | drop the `propagate` check |
| HK7 | `key_repeat_sends_no_text_for_a_key_without_text` | `FIELD`, `key_repeat("escape")` | `value` is empty | promise (`with_simulated_ime`, `platform/keystroke.rs:241-262`, `escape` at `:428`); A-19 | send the key name as text when `key_char` is `None`: `escape` |
| HK8 | `key_repeat_types_nothing_into_a_readonly_input` | `FIELD` and `LOCKED`, `key_repeat("a")` | `value` is empty | HTML `readonly` (the user cannot edit the value); A-16 | the text step panics on an input that is not editable, as the IME guard does |
| HK9 | `key_repeat_repeats_each_key_in_order` | `REPEATED`, `key_repeat("a b")` | log `keydown:a:true,keydown:b:true` | promise (3.4); A-3 | handle the first keystroke only: `keydown:a:true` |

HK7 sends `escape`: the input does not consume it on either platform (`input_key` returns false
for it, `inca-bridge/src/dispatch/input.rs:194`, and `key_default` does nothing for it,
`inca-bridge/src/dispatch/keys.rs:90-138`), so the key-down propagates and the text step runs
on its `key_char` branch. On Linux `ctrl-a` is `secondary-a`, which selects all and stops
propagation (`input.rs:164-167`, `keys.rs:81-85`), so it never reaches that branch.

A-3 confirms HK1 and HK2: a repeated keydown has `repeat` true and types the character again.
A-3 also backs HK9's second key. A-9 confirms HK4 and HK5. A-10 (chromium; `autoRepeat` needs
CDP) confirms HK6: the value stays empty. A-19 (chromium) confirms HK7: a repeated Escape leaves
the value empty and fires `keydown:Escape` with `repeat` true alone, with no `beforeinput` and no
`input`. A-16 (chromium) confirms HK8: the value stays empty. Its event list (`keydown`,
`beforeinput` twice, no `input`) is bridge behaviour that C owns; HK8 pins the value only.

HK4 and HK5 rely on the dispatcher taking its first modifier state from a frame
(`inca-bridge/src/dispatch/frame.rs:22`, `sync_modifiers` at `inca-bridge/src/dispatch.rs:180-184`),
which `load` draws. Several flags changed at once fire in the order Shift, Control, Alt, Meta
(`inca-bridge/src/dispatch/sink.rs:90-103`). That order is bridge behaviour of the modifier-only
keys gap, which C owns; the Harness passes the flags as given.

### Text input

| Row | Test | Steps | Expectation | Source | Mutation |
|---|---|---|---|---|---|
| HI1 | `ime_mark_sets_the_composition` | `FIELD`, `ime_mark("か")` | log `compositionupdate:か` | UI Events composition; A-4; promise (no key event) | send a replace; send a key-down before the mark |
| HI2 | `ime_commit_replaces_the_composition` | `FIELD`, `ime_mark("か")`, `ime_commit("化")` | log `compositionupdate:か,compositionupdate:化,compositionend:化` | A-4 step 2 | send a mark (no `compositionend`) or an unmark (`compositionend:か`) |
| HI3 | `ime_unmark_keeps_the_composed_text` | `FIELD`, `ime_mark("か")`, `ime_unmark()` | log `compositionupdate:か,compositionend:か` | A-4 step 3 | `ime_unmark` sends nothing |
| HI4 | `ime_operations_panic_without_a_focused_editable_input` | case `mark_on_a_div`: `KEYED`, a focused `tabindex` div, `ime_mark("か")`; case `mark_on_a_readonly_input`: `FIELD` and `LOCKED`, `ime_mark("か")`; case `commit_on_a_readonly_input`: `FIELD` and `LOCKED`, `ime_commit("か")`; case `unmark_on_a_readonly_input`: `FIELD` and `LOCKED`, `ime_unmark()` | panics, "no focused editable input" | promise; A-14 | drop either operand of the guard; drop the guard from one of the three operations: the bridge fires `beforeinput` for the commit or ignores the unmark (`inca-bridge/src/dispatch/input/edit.rs:58-70`), and the case does not panic |
| HI5 | `ime_mark_again_replaces_the_composition` | `FIELD`, `ime_mark("か")`, `ime_mark("かな")` | `value` is `かな` | A-8 step 1 | pass the replacement range `Some(0..0)`: `かなか` |
| HI6 | `ime_mark_leaves_the_caret_after_the_text` | `FIELD`, `ime_mark("かな")`, `ime_unmark()`, `keystrokes("b")` | `value` is `かなb` | A-8 step 2 | pass the selected range `Some(0..0)`: `bかな` |
| HI7 | `ime_mark_replaces_the_selection` | `FIELD` and `ABC`, `keystrokes("secondary-a")`, `ime_mark("か")` | `value` is `か` | A-8 step 3 | pass the replacement range `Some(0..0)`: `かabc` |
| HI8 | `ime_commit_without_a_composition_replaces_the_selection` | `FIELD` and `ABC`, `keystrokes("secondary-a")`, `ime_commit("x")` | `value` is `x` | A-8 step 4 | pass the replacement range `Some(0..0)`: `xabc` |
| HC1 | `clipboard_reads_what_the_app_copied` | `FIELD` and `ABC`, `keystrokes("secondary-a secondary-c")` | `clipboard()` is `Some("abc")` | A-6 step 1 | `clipboard` returns `None` |
| HC2 | `set_clipboard_is_what_the_app_pastes` | `FIELD`, `set_clipboard("pasted")`, `keystrokes("secondary-v")` | `value` is `pasted` | A-6 step 2 | `set_clipboard` writes nothing |
| HC3 | `clipboard_is_none_before_any_write` | `FIELD`, `clipboard()` | `None` | promise (3.5; the test platform starts with no item, `platform/test/platform.rs:161`) | return `Some("")` for an empty clipboard |

A-4 (chromium only, CDP) confirms HI1 and HI3. For HI2 a commit of other text fires
`compositionupdate` with the committed text before `compositionend`; the host does the same for a
replace while composing (`inca-bridge/src/dispatch/input/edit.rs:78-88`). A-6 confirms HC1 (copy)
and HC2 (paste).

HI4's `div` case loads `KEYED` (`harness.rs:308-324`). The text tests reach it once the constant is
`pub(super)` in the test module of `harness.rs`, a change to test code only.

A-8 (chromium) confirms HI5 (`かな`, never `かかな`), HI6 (`かなb`), HI7 (`か`) and HI8 (`x`, no
composition event). A-14 (chromium) backs HI4's case `mark_on_a_readonly_input`; the three other
cases pin the Harness promise (section 5, "Pinned without a measurement"). Steps the rows here do
not log inform C: with a selection, `compositionstart.data` holds the selected text (`abc`, A-8
step 3), and a composition set to the empty string fires `compositionupdate:""` and
`compositionend:""` (A-8 step 5). HI1 to HI3 rest on chromium (A-4).

HI4 is one `#[gpui_cases]` test with four rows and `#[should_panic]`
(`inca-test-macros/tests/cases.rs:41-47` shows the combination). Each case passes its fixture and
its operation as a `fn(&mut Harness)`, as `the_handler_forwards_each_write` passes its call
(`inca-gpui/src/element/input.rs:569`). `secondary` is Control on Linux and Command on macOS
(`platform/keystroke.rs:116-118`), the key the host edits with
(`inca-bridge/src/dispatch/input.rs:142-179`), so HC1, HC2, HI7 and HI8 need no platform
parameter. A-13 (macOS) is not run: it needs a Mac.

#### Coverage the IME route leaves

The IME operations and the text step of `key_repeat` call a handler the Harness builds. The input
element registers one `TextInputHandler` at paint, built from one node and one `editable` flag
(`inca-gpui/src/element/input.rs:309-311`), and every method of that handler reads the same two
fields. The registered handler is pinned as follows:

- Its node: `keystrokes` reaches the registered handler through `dispatch_input`, which calls
  `replace_text_in_range` (`window.rs:5475-5480`), so the typing tests fail on a wrong node. A
  wrong node for composition alone cannot occur, since composition calls the same handler value.
- Its composition methods: the `inca-gpui` tests run the same type over a probe (`handler_over`,
  `input.rs:493`). `the_handler_forwards_each_write` (`input.rs:567`) pins that
  `replace_and_mark_text_in_range` and `unmark_text` send `InputRequest::Mark` and
  `InputRequest::Unmark`, and `the_handler_reports_the_composition_in_utf16` (`input.rs:528`)
  pins `marked_text_range`. These tests move with their code in the re-layout.
- Its `editable` flag: `the_handler_accepts_text_only_when_editable` (`input.rs:624`) and
  `the_handler_prefers_ime_only_when_editable` (`input.rs:639`) pin the answer of a built
  handler. The value the paint passes in (`input.rs:310`) is read by `gpui` only for the platform
  text input configuration (`window.rs:3419`) and for character input (`window.rs:5910`). The
  test platform shows neither: `TestAppContext::test_window` is `pub(crate)`
  (`app/test_context.rs:620`), and `keystrokes` sends `prefer_character_input` false
  (`window.rs:5467`). So no Harness operation reaches that value, and it is listed under "Not
  pinnable today". BACKLOG fact: a re-layout that passes a wrong `editable` flag at paint passes
  every test of the repository.

### Scrollbars

| Row | Test | Steps | Expectation | Source | Mutation |
|---|---|---|---|---|---|
| HB1 | `scrollbars_overlay_reserves_no_strip` | `BARRED`, `scrollbars(Overlay)` | `client` is 100 | CSS Overflow 3, `scrollbar-gutter` (overlay scrollbars create no scrollbar gutter, `specs/w3c/csswg-drafts/css-overflow-3/Overview.bs:902-912`, `:929-930`); CSSOM View `clientWidth` (`specs/w3c/csswg-drafts/cssom-view-1/Overview.bs:1700`) | `Scrollbars::of` skips the stored mode: 85; `scrollbars` drops its `settle`: 85 (the last drawn frame) |
| HB2 | `scrollbars_classic_after_overlay_reserves_the_strip` | `BARRED`, `scrollbars(Overlay)`, `scrollbars(Classic)` | `client` is 85 | promise (3.6); the 15 px strip is C-15 of `measure-results-p1-C.md` (Chromium, 15 px) | `scrollbars` stores the mode only for `Overlay`: 100 |

HB1 pins the whole route: the stored mode, `Scrollbars::of`, `HostedApp::render`, the gutter that
`node_gutter` records (`inca-host/src/app.rs:125-137`) and the `clientWidth` read. HB2 pins that a
later call replaces the mode. The branch of `Scrollbars::of` with no stored mode keeps the pins it
has today: every classic test of the Harness and of `inca-tests` (HP5, SB-3).

### Pinned without a measurement

Each row below pins what the host or the Harness gives today with no Mac run or no Chromium result
behind the part named. The other parts of the row keep the source of its table. A Chromium result
counts as a measurement, since Chromium is the reference where the standard is open (P3). So a row
that rests on Chromium alone is not listed: HI1 to HI3 (A-4), HI5 to HI8 (A-8), HK6 (A-10), HK7
(A-19) and HK8 (A-16).

| Row | Test | Part without a measurement | Request |
|---|---|---|---|
| HS1 | `scroll_on_a_text_leaf_scrolls_its_container` | the vertical distance (A-7 measures the horizontal axis) | A-26 |
| HS3 | `scroll_with_passes_its_delta_and_modifiers` | `deltaMode` 1 for a line delta (UI Events alone; no driver sends one, A-11); macOS | A-20, A-13 |
| HP8 | `mouse_down_elsewhere_moves_with_no_button_pressed` | the right press on the thumb during a left drag | A-24 |
| HP10 | `move_to_the_same_point_moves_again` | the whole row (Harness promise; A-12 shows no browser rule) | none |
| HP13 | `mouse_down_at_the_start_point_sends_no_move` | a press with no move before it | A-23 |
| HP14 | `mouse_down_after_an_activation_moves_again` | the whole row (Harness promise over the position the test platform reports) | none |
| HW3 | `deactivate_window_panics_on_an_inactive_window` | the whole row (Harness promise) | none |
| HW4 | `activate_window_panics_on_an_active_window` | the whole row (Harness promise) | none |
| HW5 | `activate_window_reports_no_modifier_key_held` | a key held across an activation | A-22 |
| HW6 | `deactivate_window_reports_no_modifier_key_held` | a key released while the window is inactive | A-21 |
| HK3 | `key_repeat_panics_on_an_unparseable_key` | the whole row (Harness promise) | none |
| HK9 | `key_repeat_repeats_each_key_in_order` | the order of two repeated keys (A-3 repeats one) | none |
| HI4 | `ime_operations_panic_without_a_focused_editable_input` | cases `mark_on_a_div`, `commit_on_a_readonly_input` and `unmark_on_a_readonly_input` (Harness promise; A-14 measures `mark_on_a_readonly_input` alone) | A-27 |
| HI7 | `ime_mark_replaces_the_selection` | macOS with Command | A-13 |
| HI8 | `ime_commit_without_a_composition_replaces_the_selection` | macOS with Command | A-13 |
| HC1 | `clipboard_reads_what_the_app_copied` | macOS with Command | A-13 |
| HC2 | `set_clipboard_is_what_the_app_pastes` | macOS with Command | A-13 |
| HC3 | `clipboard_is_none_before_any_write` | the whole row (Harness promise) | none |
| HB1 | `scrollbars_overlay_reserves_no_strip` | an overlay `clientWidth` in an engine (the standard text alone) | A-25 |
| HB2 | `scrollbars_classic_after_overlay_reserves_the_strip` | the switch back (Harness promise; C-15 measures the strip) | none |

The rows marked "none" pin a Harness promise or a value no browser defines. HW5 and HW6 pin the
test platform's answer, which reports no held modifier. Whether the host differs from Chromium for
a key held across an activation or released while inactive is unknown until A-21 and A-22 run. No
BACKLOG fact names a browser value now; the fact of 3.3 names both tests and gains the browser
value when a run shows one.

### Not pinnable today

| Behaviour | Reason |
|---|---|
| A modifier key that the platform reports held at an activation becomes the baseline with no key event (3.3) | no Harness operation makes the test platform report a held modifier: `TestWindow::modifiers` returns `Modifiers::default()` and has no setter (`platform/test/window.rs:357-359`). BACKLOG fact of 3.3. |
| The `editable` flag that the input element passes at paint (section 5, "Coverage the IME route leaves") | no Harness operation reads the platform text input configuration or sends character input: `TestAppContext::test_window` is `pub(crate)` (`app/test_context.rs:620`) and `keystrokes` sends `prefer_character_input` false (`window.rs:5467`). BACKLOG fact of section 5. |

## 6. Existing Harness tests (P6)

Decision per test. "Keep" means the test stays as it is. `HostedApp.session.engine` is an
`inca_jsenv::Engine` (`inca-host/src/app/session.rs:64-68`). `layout-policy.md` keeps
`inca-jsenv` at layer 0 and `inca-host` at layer 4 (`layout-policy.md:39`, `:55`), so the path the
tests read the log through stays in place. `Host` is the JS-free session state that layer 2 takes
(`layout-policy.md:49-52`); the tests that reach it are named below.

### `crates/inca-host/src/harness.rs`

| Test | Reaches | Decision |
|---|---|---|
| `settle_flushes_a_microtask_mount` | `HostedApp.session.engine` (`harness.rs:147-164`) | Keep. It pins the `settle` promise. |
| `scroll_on_a_text_leaf_scrolls_its_container` | `EventDispatcher::scroll_handle` through `inca_gpui::EventSink` (`harness.rs:141`, `191-197`) | Rewrite as HS1 `scroll_on_a_text_leaf_scrolls_its_container`: `SCROLLER` with `load_listening`, `scroll(leaf, 0, -20)`, expectation `assert_eq!` of `inner`'s snapshot `y` with its value before less 20, as the old test asserts (`harness.rs:207`). It pins where `scroll` aims through the container's offset, as the old test did. Mutation: aim at `(-1, -1)`. Source: CSSOM View, wheel default action; `tests/tests/ui/scroll.rs:17-27` pins the same distance in an app. |
| `scroll_moves_the_horizontal_offset` | same | Rewrite as HS2 `scroll_passes_both_deltas_to_the_wheel_event`: `SCROLLER` with `load_listening`, `scroll(container, -25, -20)`, log `25:20`. Mutation: drop `dx`. Source: A-2 step 1. The horizontal offset moves to HM1 (below). |
| `click_aims_at_content_scrolled_out_of_its_viewport` | `center_of` (private to the Harness) | Keep. |
| `click_on_a_node_that_was_not_drawn_uses_its_ancestor` | `center_of` | Keep. |
| `keystrokes_panic_on_an_unparseable_key`, `key_up_panics_on_an_unparseable_key` | nothing | Keep. |
| `keystrokes_press_each_key_in_order_and_release_none`, `key_up_releases_each_key_in_order` | `HostedApp.session.engine` through `log` | Keep. |
| `settle_panics_once_the_window_has_closed` | nothing | Keep. |
| `advance_clock_runs_a_due_timer_before_it_returns` | `session.engine` through `eval_f64` | Keep. |
| `settle_runs_a_pending_frame_callback_once`, `settle_leaves_a_nested_frame_request_to_the_next_settle` | same | Keep. |

The `use inca_gpui::EventSink;` line (`harness.rs:141`) and the `offset` helper
(`harness.rs:191-197`) go with the rewrite.

### `crates/inca-host/src/harness/pointer.rs`

| Test | Reaches | Decision |
|---|---|---|
| `load_settles_the_layout_to_the_viewport`, `load_mounts_the_bundle_and_reports_bounds`, `load_panics_when_the_bundle_throws` | `session.engine` | Keep. |
| `click_reaches_a_listener_on_the_node`, `click_on_a_text_leaf_lands_on_its_container`, `click_panics_on_an_unknown_node`, `click_with_passes_its_arguments_to_the_click` | `session.engine` | Keep. |
| `snapshot_panics_without_a_root_node` | `Host.tree` (`pointer.rs:212`) | Keep. `Harness::snapshot` reads the same field (`harness.rs:67-70`), so the re-layout edits both in one place; no public input can remove the root. |
| `hover_fires_mouseenter_once` | `session.engine` | Keep. It pins the documented `hover` promise (`pointer.rs:65-68`): one move into the node and no leave. The bridge's enter and leave rules are pinned in the bridge (`inca-bridge/tests/event_dispatch/hover.rs:17`, name read only). |
| `hover_again_after_leaving_fires_mouseenter_again`, `unhover_before_any_hover_fires_nothing`, `hover_on_a_text_leaf_lands_on_its_container`, `a_zero_size_node_resolves_to_its_own_point` | `session.engine` or `center_of` | Keep. |

### Coverage moved to `inca-tests`

| Row | Test | Fixture | Steps | Expectation | Source |
|---|---|---|---|---|---|
| HM1 | `scrolling_right_moves_the_children_left` in `tests/tests/ui/scroll.rs` | `tests/tests/ui-fixtures/scroll.vue` gains a fourth child of its row, `wide`: a 100x100 `overflow: 'scroll'` box, `display: 'flex'`, `flex_direction: 'row'`, holding `wide-first`, `wide-second`, `wide-third`, each 80x60 with `flex_shrink: 0`; the row's `width` goes from 300 to 400 | `h.scroll(wide, -30.0, 0.0)` | `near(x(wide-first), before - 30.0)` | A-7 |

A-7 confirms HM1: `scrollLeft` is 30 after `wheel(30, 0)`. A-2 step 1
confirms HS2 (`25:20`, `deltaMode` 0).

The existing tests of `scroll.rs` that load `scroll` read `y` and the `seen` text only
(`scroll.rs:17-72`), and the window takes the content size (`inca-host/src/app.rs:189-193`), so
the wider row changes none of them.

HM1 holds the horizontal-offset behaviour that `scroll_moves_the_horizontal_offset` pinned. It
reads `bounds.x` from the snapshot as `y` does in `common.rs`; the test file gets a local `x`
helper beside its `node` helper (`scroll.rs:13-15`). HS1 keeps the vertical offset of a wheel on a
text leaf.

## 7. Shared items

| Item | Owner | Users |
|---|---|---|
| `move_to`, `mouse_down`, `mouse_up` | A | C (pointer capture, press and release on two nodes, scrollbar) |
| `activate_window`, `deactivate_window`, and the promise that an activation or a deactivation reports no modifier key held | A | C (window activation) |
| `ime_mark`, `ime_commit`, `ime_unmark`, `set_clipboard`, `clipboard` | A | C (IME, clipboard) |
| `key_repeat`, `set_modifiers` | A | C (key repeat, modifier-only keys) |
| `scroll_with` | A | C (wheel with modifiers, wheel by lines) |
| `scrollbars` and the re-export `inca_host::harness::Scrollbars` | A | C (group OV, overlay scrollbars) |
| HM1, the horizontal wheel offset in `tests/tests/ui/scroll.rs` | A | B: no second horizontal-offset viewpoint |
| The scrollbar point rule of section 2: thumb at `(right - 8, top + 10)` of a borderless container scrolled to 0, the strip `right - 15` to `right`. No Harness operation. | A (the rule) | C (gap 4, through its `inset` helper) |

The Harness function list in `tmp/TEST-RULES.md` ("Harness tests pin the `Harness`") names
today's functions. The orchestrator adds the new names; this design does not edit that file.

## 8. Files changed

- `crates/inca-host/src/harness.rs`: `activate_window`, `deactivate_window`, `key_repeat`,
  `set_modifiers`, `mod text;`, tests HW1 to HW6, HK1, HK3 to HK5, HK9, the rewrite HS1 and HS2,
  the `REPEATED` fixture, and `KEYED` made `pub(super)`; `scrollbars`, the `Scrollbars`
  re-export, the `BARRED` fixture and tests HB1 and HB2. About 660 lines after the change
  (estimated).
- `crates/inca-host/src/harness/pointer.rs`: `move_to`, `mouse_down`, `mouse_up`, `scroll_with`,
  tests HP1 to HP14 and HS3. About 620 lines (estimated).
- `crates/inca-host/src/harness/text.rs` (new): the IME and clipboard operations, `focused_input`,
  tests HI1 to HI8, HC1 to HC3, HK2 and HK6 to HK8 (they need `FIELD`). About 380 lines (estimated).
- `crates/inca-host/src/tests.rs`: `eval_string`.
- `tests/tests/ui/scroll.rs`: HM1.
- `tests/tests/ui-fixtures/scroll.vue`: the `wide` box of HM1.
- `crates/inca-gpui/src/element/scrollbar.rs`: the setting of `test-support` (section 2).
- `crates/inca-gpui/Cargo.toml`: the comment of `test-support`.
- `crates/inca-host/Cargo.toml`: `inca-gpui/test-support` in `test-support` and the
  `inca-gpui` dev-dependency line.
- `handbook/BACKLOG.md`: the fact of 3.3 (a modifier held at an activation, commit 6) and the
  fact of section 5 (the `editable` flag passed at paint, commit 7).

Ten files. `inca-host` already depends on `gpui`, `inca-gpui`, `inca-bridge` and `inca-node`.

## 9. Commands

```sh
cargo test -p inca-host --lib harness
cargo clippy -p inca-host --features test-support --all-targets -- -D warnings
pnpm -F incajs build && cargo test -p inca-tests --test ui scroll
cargo clippy -p inca-gpui --features test-support --all-targets -- -D warnings
cargo tree -p inca-host -e no-dev,features -i inca-gpui
```

The `cargo tree` line shows the features of `inca-gpui` in a build of the host binary: its output
holds no `test-support` line (section 2).

Then the whole-repo checks of `tmp/HANDOFF.md`, "Tests".

## 10. Commits

Title-only test commits (`handbook/GIT.md`). The scope follows
`git log -- crates/inca-host/src/harness.rs` (`1eb10fa7 test(host): ...`). Order:

1. `test(e2e): pin horizontal wheel scrolling in an app` (HM1, before the rewrite drops the old
   pin)
2. `test(host): pin the target and the deltas of the harness wheel` (HS1, HS2)
3. `test(host): press, release and move the pointer at a point in the harness` (HP1 to HP13)
4. `test(host): scroll by lines with modifiers in the harness` (HS3)
5. `test(host): change the held modifier keys in the harness` (HK4, HK5, with `REPEATED`)
6. `test(host): activate and deactivate the harness window` (HW1 to HW6, HP14 and the BACKLOG
   fact of 3.3, after commit 3 for `mouse_down` and commit 5 for `set_modifiers`)
7. `test(host): compose text through the input method in the harness` (HI1 to HI8, with
   `eval_string`, `KEYED` made `pub(super)` and the BACKLOG fact of the `editable` flag)
8. `test(host): read and write the clipboard in the harness` (HC1 to HC3)
9. `test(host): repeat keys in the harness` (HK1 to HK3, HK6 to HK9, after commit 7 for
   `focused_input` and `eval_string`)
10. `test(host): set overlay or classic scrollbars in the harness` (HB1, HB2, with the
    `inca-gpui` setting and the two `Cargo.toml` lines; the scope is the crate of the operation)

## 11. Open questions

None.

### Decided

- **`load` ends with the window inactive** (decision Q1 of 2026-11-19). `Harness::load` stays as
  it is and activates no window (section 2). A test that needs an active window calls
  `activate_window()` itself and asserts the whole log, with the window `focus` and any `focus`
  and `focusin` the activation adds on a node focused during mount
  (`inca-bridge/src/dispatch/activation.rs:25-51`): HW1, HW2, HW5, HW6, and C's CP-11 and WA rows.
  Basis: P2 keeps the Harness API source-compatible and P3 pins what the host does today.
  `a_node_focused_in_on_mounted_fires_focus` (`tests/tests/ui/keyboard.rs:10-15`) pins a fixture's
  start after `load` as `a:focus` alone, and an activation inside `load` would add the window
  `focus` and a second `focus` and `focusin` to every fixture's start.

## Modules touched

`inca-host` test-support, `inca-gpui` test-support (`Scrollbars::of` and its setting), `tests/`.
