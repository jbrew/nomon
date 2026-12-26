// A page's settings are in its address, so that a reload or a link has them. Changing one leaves the rest of the page as it is.
const MOST = 20; // the highest speed, as in QuickClick

const asked = name => new URLSearchParams(location.search).get(name);

function keep(name, value) {
    const params = new URLSearchParams(location.search);
    params.set(name, value);
    history.replaceState(null, '', `?${params}`);
}

// A setting with a menu of that name on the page. Returns its value, and calls change with every value after that.
export function choice(name, change) {
    const select = document.querySelector(`select[name=${name}]`), values = Array.from(select.options, ({value}) => value);
    select.value = values.includes(asked(name)) ? asked(name) : values[0];
    select.onchange = () => {
        keep(name, select.value);
        change(select.value);
    };
    return select.value;
}

// The speed of the clocks, with its two buttons. by() changes it by a number of steps, and calls change. With isAuto, the
// clocks set their speed by the person's timing, and the setting is how many steps faster than that, or slower.
export function speedSetting(usual, change, {isAuto = false, least = isAuto ? -9 : 1, most = isAuto ? 9 : MOST} = {}) {
    const [slower, faster, shown] = ['slower', 'faster', 'speed'].map(id => document.getElementById(id));
    const first = /^-?\d+$/.test(asked('speed')) ? Number(asked('speed')) : usual;
    const setting = {
        value: first >= least && first <= most ? first : usual,
        by(steps) {
            setting.value = Math.min(most, Math.max(least, setting.value + steps));
            keep('speed', setting.value);
            show();
            change();
        },
    };
    const show = () => {
        const {value} = setting;
        shown.textContent = !isAuto ? value : value ? `${value > 0 ? '+' : '−'}${Math.abs(value)}` : 'auto';
        slower.disabled = value === least;
        faster.disabled = value === most;
    };
    slower.onclick = () => setting.by(-1);
    faster.onclick = () => setting.by(1);
    show();
    return setting;
}
