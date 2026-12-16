"""Map a synthetic provider response into the existing Pono bar analyzer."""
from pathlib import Path
import runpy

ENGINE = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/bars.py'
analyze = runpy.run_path(str(ENGINE))['analyze']


def adapt(events, expected):
    for item in events:
        if item['instrument'] != expected or item['final'] is not True:
            raise ValueError('Require closed bars for the requested instrument')
        opening, high, low, close = item['prices']
        yield dict(time=item['start'], symbol=expected, open=opening, high=high, low=low,
                   close=close, volume=item.get('quantity'), closed=True)


if __name__ == '__main__':
    demo = [{'instrument':'DEMO', 'start':'2025-06-03T13:30:00Z', 'final':True,
             'prices':[100, 102, 99, 101]}]
    print(analyze(adapt(demo, 'DEMO'), 'DEMO', 'synthetic', seconds=60))
