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

// The speed of the clocks, with its two buttons. by() changes it by a number of steps, and calls change.
export function speedSetting(usual, change) {
    const [slower, faster, shown] = ['slower', 'faster', 'speed'].map(id => document.getElementById(id));
    const setting = {
        value: /^([1-9]|1\d|20)$/.test(asked('speed')) ? Number(asked('speed')) : usual,
        by(steps) {
            setting.value = Math.min(MOST, Math.max(1, setting.value + steps));
            keep('speed', setting.value);
            show();
            change();
        },
    };
    const show = () => {
        shown.textContent = setting.value;
        slower.disabled = setting.value === 1;
        faster.disabled = setting.value === MOST;
    };
    slower.onclick = () => setting.by(-1);
    faster.onclick = () => setting.by(1);
    show();
    return setting;
}
