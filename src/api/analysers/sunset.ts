const DAY_MS = 24 * 60 * 60 * 1000;

export type Sunset = { readonly date: string; readonly at: Date };

export type SunsetState = { readonly isPast: boolean; readonly isNear: boolean };

export function sunsetState(sunset: Sunset | undefined, now: Date, withinDays: number): SunsetState {
  if (sunset === undefined) return { isPast: false, isNear: false };
  const left = sunset.at.getTime() - now.getTime();
  return { isPast: left <= 0, isNear: left <= withinDays * DAY_MS };
}
