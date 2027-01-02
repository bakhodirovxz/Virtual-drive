import life from '@tosh/content/life.json';
import { HOURS, LOOKS, lookAt, type Look, type TimeChoice } from './daytime';
import { SEASON_DAYS, type Season } from './season';

const HOURS_PER_SECOND = 24 / (life.minutes_per_day * 60);

/** What the clock of the town shows, and how the sky looks at that hour. */
export class TownClock {
  hour: number = HOURS.day;
  season: Season = 'summer';
  #choice: TimeChoice = 'day';

  get running(): boolean {
    return this.#choice === 'running';
  }

  /** A fixed time of day stops the clock. Running goes on from the hour that it shows. */
  choose(choice: TimeChoice): void {
    this.#choice = choice;
    if (choice !== 'running') this.hour = HOURS[choice];
  }

  advance(seconds: number): void {
    if (this.running) this.hour = (this.hour + seconds * HOURS_PER_SECOND) % 24;
  }

  get look(): Look {
    return this.#choice === 'running'
      ? lookAt(this.hour, SEASON_DAYS[this.season])
      : LOOKS[this.#choice];
  }
}
