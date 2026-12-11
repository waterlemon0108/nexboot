import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import i18n from '../../i18n.js';
import { PageLogs } from './logs.jsx';

afterEach(() => { vi.restoreAllMocks(); });

function renderLogs() {
  vi.spyOn(api, 'listLogs').mockResolvedValue({
    items: [{ ID: '1', CreatedAt: '2026-01-01T00:00:00Z', Username: 'admin', Module: '镜像', Action: '新建', Detail: '', IP: '10.0.0.8', CostMs: 12, Status: 'ok' }],
    total: 1,
  });
  return render(<PageLogs/>);
}

it('操作列表头是「操作」，行里的新建仍走动作名', async () => {
  renderLogs();
  expect(await screen.findByRole('columnheader', { name: '操作' })).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'logs.action' })).toBeNull();
  expect(screen.getByText('新建')).toBeTruthy();
  await i18n.changeLanguage('en');
  await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Action' })).toBeTruthy());
  expect(screen.getByText('Create')).toBeTruthy();
});

it('登录日志失败原因按英文映射，操作日志模块筛选包含系统参数与告警', async () => {
  vi.spyOn(api, 'listLogs').mockImplementation(async ({ type }) => {
    if (type === 'login') {
      return {
        items: [{ ID: '2', CreatedAt: '2026-01-01T00:00:00Z', Username: 'alice', IP: '10.0.0.9', UserAgent: 'Mozilla', Action: '登录失败：用户名或密码错误', Status: 'err' }],
        total: 1,
      };
    }
    return { items: [], total: 0 };
  });
  await i18n.changeLanguage('en');
  render(<PageLogs/>);
  expect(await screen.findByRole('option', { name: 'Settings' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'Alarm' })).toBeTruthy();
  fireEvent.click(screen.getByText('Sign-in log'));
  expect(await screen.findByText('Sign-in failed: incorrect username or password')).toBeTruthy();
});
