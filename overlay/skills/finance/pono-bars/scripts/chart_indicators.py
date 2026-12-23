"""Deterministic indicators over a bounded chart_window/chart_index JSON page."""
import argparse
from collections import deque
from datetime import datetime, timedelta, timezone
import json
import math
import sys

MAX_BARS = 2000
MAX_BYTES = 4 * 1024 * 1024
DEFAULT = dict(sma=20, ema=20, rsi=14, atr=14)


def instant(value):
    time = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if time.utcoffset() is None:
        raise ValueError('Indicators require offset-aware candle starts')
    return time.astimezone(timezone.utc)


class Average:
    def __init__(self, period, alpha=None):
        self.period, self.alpha = period, alpha
        self.seed = deque(maxlen=period)
        self.value = None

    def push(self, x):
        if self.alpha is not None and self.value is not None:
            self.value = (1 - self.alpha) * self.value + self.alpha * x
        else:
            self.seed.append(x)
            if len(self.seed) == self.period:
                self.value = math.fsum(v / self.period for v in self.seed)
        if self.value is not None and not math.isfinite(self.value):
            raise ValueError('Indicator calculation exceeded numeric range')
        return self.value


def indicators(page, periods=None, visible_start=None):
    periods = DEFAULT.copy() if periods is None else dict(periods)
    if set(periods) != set(DEFAULT) or any(type(n) is not int or not 1 <= n <= MAX_BARS for n in periods.values()):
        raise ValueError('Specify SMA, EMA, RSI and ATR periods from 1 to 2000')
    bars = page['bars']
    seconds = page['bucket_seconds']
    if not isinstance(bars, list) or len(bars) > MAX_BARS or type(seconds) is not int or seconds <= 0:
        raise ValueError('Expected a bounded chart page with a positive fixed bucket interval')
    start, end = instant(page['start']), instant(page['end_exclusive'])
    visible = start if visible_start is None else instant(visible_start)
    interval = timedelta(seconds=seconds)
    if not start <= visible < end or (visible - start) % interval:
        raise ValueError('Visible start must align to a bucket inside the supplied chart page')
    series = {key: [] for key in periods}
    last, previous = None, None
    preceding_complete = 0

    def reset():
        return (Average(periods['sma']), Average(periods['ema'], 2 / (periods['ema'] + 1)),
                Average(periods['rsi'], 1 / periods['rsi']), Average(periods['rsi'], 1 / periods['rsi']),
                Average(periods['atr'], 1 / periods['atr']))

    sma, ema, up, down, atr = reset()
    for bar in bars:
        stamp = bar['timestamp']
        t = instant(stamp)
        if not start <= t < end or (t-start) % interval or (last is not None and t <= last):
            raise ValueError('Chart candles must be strictly increasing and aligned; duplicate timestamps are invalid')
        if last is not None and t - last != interval:
            sma, ema, up, down, atr = reset()
            previous = None
        last = t
        values = dict.fromkeys(periods)
        if type(bar['complete']) is not bool or type(bar['partial']) is not bool:
            raise ValueError('Chart indicator input must declare completeness and partial flags')
        complete = bar['complete'] and not bar['partial'] and t + interval <= end
        if complete:
            high, low, close = bar['high'], bar['low'], bar['close']
            if (not all(type(x) in (int, float) and math.isfinite(x) for x in (high, low, close))
                    or not low <= close <= high):
                raise ValueError('Invalid indicator candle prices')
            if t < visible:
                preceding_complete += 1
            values['sma'], values['ema'] = sma.push(close), ema.push(close)
            tr = high - low if previous is None else max(high - low, abs(high - previous), abs(low - previous))
            if not math.isfinite(tr):
                raise ValueError('True range exceeded numeric range')
            values['atr'] = atr.push(tr)
            if previous is not None:
                delta = close - previous
                gain, loss = up.push(max(delta, 0)), down.push(max(-delta, 0))
                if gain is not None:
                    scale = max(gain, loss)
                    values['rsi'] = 50.0 if scale == 0 else 100 * (gain / scale) / (gain / scale + loss / scale)
            previous = close
        else:
            sma, ema, up, down, atr = reset()
            previous = None
        if t >= visible:
            for key, value in values.items():
                series[key].append(dict(timestamp=stamp, value=value,
                    status='incomplete' if not complete else 'warmup' if value is None else 'ready'))
    return dict(series=series, periods=periods, history='preceding-bars' if visible > start else 'window-local',
                input_start=page['start'], visible_start=visible.isoformat(), preceding_complete=preceding_complete,
                bucket_seconds=seconds, gap_policy='reset-on-missing-incomplete-or-partial',
                volume_policy='unused; missing volume stays unknown')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for key, default in DEFAULT.items():
        p.add_argument('--' + key, type=int, default=default)
    p.add_argument('--visible-start')
    a = p.parse_args()
    try:
        payload = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise ValueError('Chart page exceeds 4 MiB')
        result = indicators(json.loads(payload), {k: getattr(a, k) for k in DEFAULT}, a.visible_start)
        print(json.dumps(result, allow_nan=False))
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError) as err:
        p.error(str(err))


if __name__ == '__main__':
    main()
