/**
 * Time of day. One real second is one game minute (a day lasts 24 real minutes). Pedestrian
 * schedules, shop hours and who is asleep at home all read it; Step 15 hangs the light cycle on it.
 */
export class Clock {
  /** Minutes since midnight. */
  minutes: number;
  /** Game minutes per real second. */
  rate = 1;

  constructor(start = 9 * 60 + 30) {
    this.minutes = start;
  }

  update(dt: number): void {
    this.minutes = (this.minutes + dt * this.rate) % 1440;
  }

  /** Hour as a fraction (13.5 = 13:30). */
  get hour(): number {
    return this.minutes / 60;
  }

  /** Is the hour inside [from, to) (wrapping past midnight when to < from)? */
  between(from: number, to: number): boolean {
    const h = this.hour;
    return from <= to ? h >= from && h < to : h >= from || h < to;
  }

  label(): string {
    const m = Math.floor(this.minutes);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
}
