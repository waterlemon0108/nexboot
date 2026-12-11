import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { Sidebar, Topbar } from './main.jsx';
import { StoreProvider } from './design/store.jsx';
import { fmtVersion } from './lib/format.js';
import i18n from './i18n.js';

afterEach(async () => {
  await i18n.changeLanguage('zh-CN');
});

describe('外壳语言', () => {
  it('切到英文后侧栏显示 Overview，版本号也换成英文', async () => {
    await i18n.changeLanguage('en');
    render(<StoreProvider><Sidebar account={{ username: 'ops' }} onLogout={() => {}}/></StoreProvider>);
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(screen.queryByText('总览')).toBeNull();
    expect(fmtVersion('dev')).toBe('Dev build');
  });

  it('语言切换器位于顶栏，侧栏用户菜单不再平铺语言项', async () => {
    const { container } = render(
      <StoreProvider>
        <Topbar onSearch={() => {}} onNotif={() => {}}/>
        <Sidebar account={{ username: 'ops' }} onLogout={() => {}}/>
      </StoreProvider>,
    );
    expect(screen.getByRole('button', { name: '语言' })).toBeTruthy();
    await userEvent.click(container.querySelector('.user-trigger'));
    const userMenu = container.querySelector('.user-menu');
    expect(userMenu).toBeTruthy();
    expect(userMenu.textContent).not.toContain('简体中文');
    expect(userMenu.textContent).not.toContain('English');
  });
});
