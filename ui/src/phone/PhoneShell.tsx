// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone shell: a remote for a house you are looking at. One column,
// at most 480 px wide, centered on the page background; the screen, then
// the tab bar in thumb reach. A sheet sits over its parent screen; a task
// screen (Adjust, Trying on, Why is it dark?) has the column to itself and
// closes with the down arrow at its top.
//
// Landmarks: the screen is <main>, the tab bar is a <nav>. The tab bar
// comes after the screen in reading order, so the screen is the first
// thing the keyboard and a screen reader reach.

import { Button } from 'react-aria-components';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { closeTo, type Location } from '../app/router.ts';
import { heading, parentPath, ROUTES, type Match } from '../app/routes.ts';
import { DeskJob, NotFound, pageKey, pageTitle, Placeholder, usePage, useScreenChange } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { HouseStage } from '../app/HouseStage.tsx';
import type { Shape as Kind } from '../app/routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './PhoneShell.module.css';
import text from '../styles/type.module.css';
import { Sheet } from '../kit/Sheet.tsx';
import { TabBar } from './TabBar.tsx';
import { Tonight } from './Tonight.tsx';
import { Looks } from './Looks.tsx';
import { TryOnScreen } from './TryOn.tsx';
import { PlacePicker } from './PlacePicker.tsx';
import { TryOnBar } from './TryOnBar.tsx';
import { cx } from '../styles/cx.ts';

/** parentMatch is the route a sheet sits over, with the sheet's parameters. */
/** The live picture of the house, on the screens whose shape has it: Tonight, and Tonight under its sheets. */
const pictureFor = (shape: Kind) => (shape === 'tonight' ? <HouseStage shell="phone" /> : undefined);

function parentMatch(m: Match): Match | null {
  const route = ROUTES.find((r) => r.path === m.route.parent);
  return route ? { route, params: m.params, query: {} } : null;
}

export function PhoneShell({ loc }: { loc: Location }) {
  const page = usePage(loc, 'phone');
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);

  let screen;
  let sheet = null;
  let tabs = true;
  let tab: 'tonight' | 'looks' | undefined;

  if (page.kind !== 'page') {
    screen = <NotFound page={page} shell="phone" />;
  } else {
    const { match: m } = page;
    const close = () => closeTo(parentPath(m) ?? '');
    tab = m.route.tab;
    switch (m.route.phone) {
      case 'tab':
      case 'screen':
        if (m.route.name === 'tonight') {
          screen = <Tonight />;
          break;
        }
        if (m.route.name === 'looks') {
          screen = <Looks forPlace={m.query['for']} />;
          break;
        }
        screen = <Placeholder title={page.heading} shape={m.route.phoneShape} shell="phone" picture={pictureFor(m.route.phoneShape)} />;
        break;
      case 'sheet': {
        const under = parentMatch(m);
        screen = under?.route.name === 'tonight' ? <Tonight /> : under && (
          <Placeholder title={heading(under, 'phone')} shape={under.route.phoneShape} shell="phone" picture={pictureFor(under.route.phoneShape)} />
        );
        sheet = (
          <Sheet title={page.heading} onClose={close}>
            <p className={cx(text.m, styles.sheetLine)}>{WORDS.notBuilt}</p>
            <Shape kind={m.route.phoneShape} />
          </Sheet>
        );
        break;
      }
      case 'task':
        tabs = false;
        if (m.route.name === 'try') {
          screen = <TryOnScreen query={m.query} />;
          break;
        }
        if (m.route.name === 'try-place') {
          screen = <PlacePicker />;
          break;
        }
        screen = (
          <Placeholder
            title={page.heading}
            shape={m.route.phoneShape}
            shell="phone"
            lead={
              <Button className={cx(styles.close)} aria-label={WORDS.close} onPress={close}>
                <Icon name="down" />
              </Button>
            }
          />
        );
        break;
      case 'deskJob':
        screen = <DeskJob title={page.heading} />;
        break;
    }
  }

  return (
    <div className={styles.column} data-column data-tabs={tabs || undefined}>
      <ConnectionBar shell="phone" />
      <GateRegion>
        <main id="main" className={styles.main}>
          {screen}
        </main>
      </GateRegion>
      {tabs && <TryOnBar />}
      {tabs && <TabBar current={tab} />}
      {sheet}
    </div>
  );
}
