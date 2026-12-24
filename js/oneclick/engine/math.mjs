export class UserDelayModel {
    // Keep older checkpoints out of the public snapshot copied on every frame.
    #older;

    constructor({mu = 0.05, sigma2 = 0.0144, n_samples = 0} = {}, keepHistory = true) {
        if (!Number.isFinite(mu) || !Number.isFinite(sigma2) || sigma2 <= 0 ||
            !Number.isSafeInteger(n_samples) || n_samples < 0) throw new RangeError('Invalid initial delay calibration');
        this.mu = mu;
        this.sigma2 = sigma2;
        this.n_samples = n_samples;
        this.#older = keepHistory ? [] : null;
        this.lambda = 0.9;
        this.sigma2_min = 0.0025;
        this.bootstrap_n = 3;
        this.last_update = null;
    }

    update(dt) {
        if (this.last_update) this.#older?.push(this.last_update);
        this.last_update = { mu: this.mu, sigma2: this.sigma2, n_samples: this.n_samples };
        var mu_old = this.mu;
        this.mu = this.lambda * this.mu + (1 - this.lambda) * dt;
        var diff = dt - mu_old;
        this.sigma2 = this.lambda * this.sigma2 + (1 - this.lambda) * diff * diff;
        if (this.sigma2 < this.sigma2_min) this.sigma2 = this.sigma2_min;
        this.n_samples += 1;
    }

    rollback() {
        if (this.last_update !== null) {
            this.mu = this.last_update.mu;
            this.sigma2 = this.last_update.sigma2;
            this.n_samples = this.last_update.n_samples;
            this.last_update = this.#older?.pop() ?? null;
        }
    }

    get_offset() {
        return this.n_samples >= this.bootstrap_n ? this.mu : 0;
    }

    log_likelihood(yin) {
        var diff = yin - this.mu;
        return -0.5 * Math.log(2 * Math.PI * this.sigma2) - (diff * diff) / (2 * this.sigma2);
    }
}


export class SpacedArray{
    constructor(nels){
        this.rev_arr = [];
        var insert_pt = 0;
        var level = 0;
        for (var index = 0; index < nels; index++) {
            this.rev_arr.splice(insert_pt, 0, index + 1);
            insert_pt += 2;
            if (insert_pt > 2 * (2 ** level - 1)) {
                insert_pt = 0;
                level += 1;
            }
        }
        this.rev_arr.splice(0, 0, 0);

        this.arr = [];
        for (index=0; index < nels + 1; index++) {
            this.arr.push(0);
        }
        for (index=0; index < nels + 1; index++) {
            this.arr[this.rev_arr[index]] = index;
        }
    }
}


export function logAddExp(a, b) {
    const maximum = Math.max(a, b);
    return maximum + Math.log(Math.exp(a - maximum) + Math.exp(b - maximum));
}
export function argMax(values) {
    let best = 0;
    for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
    return best;
}
