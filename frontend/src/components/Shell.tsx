import type { ReactNode } from "react";
import { linkProps } from "../lib/router";
import { Icon } from "./Icon";
import { PersonPicker } from "./PersonPicker";
import { RecipeTabs } from "./RecipeTabs";
import styles from "./Shell.module.css";
import { TimerStrip } from "./TimerStrip";

export interface NavItem { to: string; label: string; icon: string; badge?: number }

export function Shell({ path, nav, children }: { path: string; nav: NavItem[]; children: ReactNode }) {
  const current = (to: string) =>
    to === "/"
      ? path === "/" || path.startsWith("/r/")
      : to === "/settings"
        ? path.startsWith("/settings") || path.startsWith("/more")
        : path.startsWith(to);
  // Phone: a recipe replaces the bottom bar with its own Cook bar (back is the way out).
  const docked = /^\/r\/[^/]+\/?$/.test(path);
  return (
    <div className={styles.shell} data-docked={docked || undefined}>
      <nav className={styles.tabbar} aria-label="Main">
        <div className={styles.tabbarInner}>
          <a className={styles.wordmark} {...linkProps("/")}>cookt</a>
          <div className={styles.navLinks}>
            {nav.map((item) => (
              <a key={item.to} className={styles.tab} aria-current={current(item.to) ? "page" : undefined} {...linkProps(item.to)}>
                <Icon name={item.icon} size={20} />
                <span>
                  {item.label}
                  {item.badge ? <span className={styles.badge}>{item.badge}</span> : null}
                </span>
              </a>
            ))}
          </div>
          <span className={styles.person}><PersonPicker variant="bar" /></span>
        </div>
      </nav>
      <RecipeTabs />
      <main className={styles.main}>{children}</main>
      <TimerStrip hidden={path.endsWith("/cook")} />
    </div>
  );
}
