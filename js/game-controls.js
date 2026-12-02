// The event sheet, ready-screen text objects and original pause-menu buttons
// all refer to the same twenty Construct keyboard variables.
(() => {
    "use strict";

    const store = "tank-trouble-2.controls.v1";
    const actions = ["Up", "Down", "Left", "Right", "Fire"];
    const {language, text} = TankUIText;
    const readyText = [[110,106,108,109,107], [117,113,115,116,114],
        [124,120,122,123,121], [131,127,129,130,128]];
    const legacyButton = [[164,165,162,163,161], [159,155,157,158,156],
        [170,171,168,169,167], [173,172,175,174,176]];
    const bindings = readyText.flatMap((row, p) => row.map((type, a) => ({
        id: `P${p + 1}${actions[a]}_`, player: p + 1, action: actions[a],
        caption: text.actions[a], readyType: type, legacyType: legacyButton[p][a]
    })));
    const byId = new Map(bindings.map(b => [b.id, b]));
    const keyNames = {8:"退格", 9:"Tab", 13:"Enter", 16:"Shift", 17:"Ctrl", 18:"Alt",
        19:"Pause", 20:"Caps Lock", 32:"空格", 33:"PgUp", 34:"PgDn", 35:"End", 36:"Home",
        37:"←", 38:"↑", 39:"→", 40:"↓", 45:"Ins", 46:"Del", 106:"Num *", 107:"Num +",
        109:"Num −", 110:"Num .", 111:"Num /", 186:";", 187:"=", 188:",", 189:"−", 190:".",
        191:"/", 192:"`", 219:"[", 220:"\\", 221:"]", 222:"'"};
    let vars, saved = {}, draft = null, capturing = null;
    const buttons = new Map();
    const status = document.getElementById("panel-status");

    function code(event) {
        // A keypad with Num Lock off can report Insert/End. Preserve physical
        // keypad digits in both the binding editor and the game's input plugin.
        const numpad = /^Numpad([0-9])$/.exec(event.code);
        if (numpad) return 96 + Number(numpad[1]);
        const digit = /^Digit([0-9])$/.exec(event.code);
        if (digit) return 48 + Number(digit[1]);
        return event.which || event.keyCode;
    }

    function label(n, compact = false) {
        if (n >= 96 && n <= 105) return (compact ? "N" : "小键盘 ") + (n - 96);
        if (n >= 48 && n <= 57) return (compact ? "" : "顶排 ") + (n - 48);
        if (n >= 65 && n <= 90) return String.fromCharCode(n);
        if (n >= 112 && n <= 123) return "F" + (n - 111);
        return keyNames[n] || "Key " + n;
    }

    function settingsLabel(n) {
        if (language === "zh") return label(n);
        if (n >= 96 && n <= 105) return "Numpad " + (n - 96);
        if (n >= 48 && n <= 57) return "Top Row " + (n - 48);
        if (n === 8) return "Backspace";
        if (n === 32) return "Space";
        return label(n);
    }

    function effective(b, overrides, players) {
        // Original 4 Player Control sets P1Fire_ to Ctrl on layout start.
        return overrides[b.id] ?? (b.id === "P1Fire_" && players === 4 ? 17 : vars.get(b.id).initial);
    }

    function findConflict(overrides) {
        // P1's two mode-dependent default keys must both be considered.
        for (const players of [3, 4]) {
            const owners = new Map();
            for (const b of bindings) {
                const key = effective(b, overrides, players);
                if (owners.has(key)) return [key, owners.get(key), b];
                owners.set(key, b);
            }
        }
    }

    function describe(b) { return "P" + b.player + " " + b.caption; }

    function apply(rt) {
        if (!vars) {
            vars = new Map(rt.all_global_vars.map(v => [v.name, v]));
            try {
                const data = JSON.parse(localStorage.getItem(store) || "{}");
                if (data && typeof data === "object") {
                    const entries = Object.entries(data).filter(([id, n]) =>
                        byId.has(id) && Number.isInteger(n) && n > 0 && n < 256);
                    const restored = Object.fromEntries(entries);
                    if (!findConflict(restored)) saved = restored;
                }
            } catch { /* Browser storage can be unavailable. Keep the session playable. */ }
        }
        const players = Number(rt.running_layout.name[0]) || 1;
        for (const b of bindings) {
            const n = effective(b, saved, players);
            vars.get(b.id).setValue(n);
            for (const text of rt.types_by_index[b.readyType].instances) {
                cr.plugins_.Text.prototype.acts.SetText.call(text, label(n, true));
            }
            for (const button of rt.types_by_index[b.legacyType].instances) {
                cr.plugins_.Button.prototype.acts.SetText.call(button, b.action + ": " + label(n));
            }
        }
    }

    function render() {
        const players = Number(cr_getC2Runtime().running_layout.name[0]) || 1;
        for (const b of bindings) {
            const button = buttons.get(b.id);
            const n = effective(b, draft, players);
            const dynamic = b.id === "P1Fire_" && !(b.id in draft);
            button.textContent = dynamic ? text.defaultFire : settingsLabel(n);
            button.setAttribute("aria-pressed", String(b === capturing));
            button.setAttribute("aria-label", text.bindingLabel(describe(b), button.textContent));
        }
    }

    function capture(b) {
        capturing = b;
        status.textContent = text.bindingPrompt(describe(b));
        render();
        buttons.get(b.id).focus();
    }

    function open(initial) {
        draft = {...saved};
        capturing = null;
        if (!buttons.size) {
            const groups = document.getElementById("key-groups");
            for (let player = 1; player <= 4; player++) {
                const group = document.createElement("fieldset");
                group.className = "key-group";
                group.dataset.player = player;
                const legend = document.createElement("legend");
                legend.textContent = "P" + player;
                group.append(legend);
                for (const b of bindings.filter(entry => entry.player === player)) {
                    const wrapper = document.createElement("label");
                    wrapper.textContent = b.caption;
                    const button = document.createElement("button");
                    button.type = "button";
                    button.dataset.bind = b.id;
                    button.addEventListener("click", () => capture(b));
                    buttons.set(b.id, button);
                    wrapper.append(button);
                    group.append(wrapper);
                }
                groups.append(group);
            }
        }
        render();
        if (initial) capture(initial);
    }

    function keydown(event) {
        if (!capturing) return false;
        event.preventDefault();
        if (event.repeat || event.isComposing) return true;
        if (event.key === "Escape") {
            capturing = null;
            status.textContent = text.bindingCancelled;
        } else {
            const n = code(event);
            if (!n || n >= 256 || [91, 92, 93, 229].includes(n)) {
                status.textContent = text.bindingInvalid;
                return true;
            }
            const next = {...draft, [capturing.id]: n};
            const collision = findConflict(next);
            if (collision) {
                const [, first, second] = collision;
                status.textContent = text.bindingConflict(settingsLabel(n), describe(first), describe(second));
                return true;
            }
            draft = next;
            status.textContent = text.bindingSelected(describe(capturing), settingsLabel(n));
            capturing = null;
        }
        render();
        return true;
    }

    document.getElementById("keys-default").addEventListener("click", () => {
        draft = {};
        capturing = null;
        status.textContent = text.bindingDefaults;
        render();
    });
    document.getElementById("keys-cancel").addEventListener("click", () => TankShell.closePanel());
    document.getElementById("keys-save").addEventListener("click", () => {
        try { localStorage.setItem(store, JSON.stringify(draft)); }
        catch {
            status.textContent = text.bindingStorageFailed;
            return;
        }
        saved = draft;
        apply(cr_getC2Runtime());
        TankShell.closePanel();
    });

    window.TankControls = Object.freeze({
        apply, open, code, keydown,
        // Action 444 in the export, called for the selected original Controls button.
        editLegacy() {
            const binding = bindings.find(b => b.legacyType === this.type.index);
            if (binding) TankShell.openSettings(binding);
        }
    });
})();
