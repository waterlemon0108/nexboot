import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguageChoices } from './design/language.jsx';
import { LoginPage } from './design/pages/login.jsx';
import { textFromCode } from './lib/text.js';
import i18n, { LANGUAGE_KEY } from './i18n.js';

afterEach(async () => {
  localStorage.removeItem(LANGUAGE_KEY);
  await i18n.changeLanguage('zh-CN');
});

describe('界面语言', () => {
  it('默认简体中文，并写到页面语言', () => {
    expect(i18n.language).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.title).toBe('NexBoot · 无盘终端平台');
  });

  it('RHEL 首次启动用自己的句子，不写成 Ubuntu', async () => {
    expect(i18n.t('install.report.linuxFirstBoot')).toBe('Linux 首次启动成功，等待关机保存镜像');
    expect(i18n.t('install.report.linuxVerified')).toBe('Linux 普通无盘启动回报成功');
    await i18n.changeLanguage('en');
    expect(i18n.t('install.report.linuxFirstBoot')).toBe('Linux first boot succeeded. Waiting to shut down and save the image.');
    expect(i18n.t('install.report.linuxVerified')).toBe('Linux diskless boot reported success.');
    expect(i18n.t('install.report.ubuntuFirstBoot')).toContain('Ubuntu');
  });

  it('切到英文后记住选择，页面语言和标签页标题跟着变', async () => {
    render(<LanguageChoices/>);
    const trigger = screen.getByRole('button', { name: '语言' });
    expect(trigger.textContent).toContain('简体中文');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await userEvent.click(trigger);
    expect(screen.getByRole('listbox', { name: '语言' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '简体中文' }).getAttribute('aria-selected')).toBe('true');

    await userEvent.click(screen.getByRole('option', { name: 'English' }));
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('NexBoot · Diskless Endpoint Platform');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Language' }).textContent).toContain('English');
  });

  it('登录页品牌副标题在英文模式下只显示英文，不拼接中文后缀', async () => {
    await i18n.changeLanguage('en');
    const { container } = render(<LoginPage onLogin={() => {}}/>);
    expect(screen.getByText('Diskless Endpoint Platform')).toBeTruthy();
    expect(screen.queryByText(/无盘终端平台/)).toBeNull();

    const trigger = screen.getByRole('button', { name: 'Language' });
    expect(container.querySelector('.login-top')?.contains(trigger)).toBe(true);
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('option', { name: '简体中文' }));
    expect(i18n.language).toBe('zh-CN');
    expect(screen.getByText('Diskless Endpoint Platform · 无盘终端平台')).toBeTruthy();
  });

  it('英文模式下能递归展开超管保存失败与 VIP 冲突等嵌套错误码', async () => {
    await i18n.changeLanguage('en');
    const hiveMsg = textFromCode('apiErr.1e53e75168', {
      a0: '001122334455',
      a1: 'fallback',
      a1_code: 'storageErr.superHive.dirty',
      a1_args: JSON.stringify({
        reason: 'fallback',
        reason_code: 'errPhrase.hiveReplayFailed',
        reason_args: JSON.stringify({ reason: 'corrupt header' }),
      }),
    }, 'fallback');
    expect(hiveMsg).toContain('001122334455');
    expect(hiveMsg).toContain('registry transaction log replay failed: corrupt header');

    const vipMsg = textFromCode('apiErr.300b62be9a', {
      a0: '192.168.10.25',
      a1: 'fallback',
      a1_items: JSON.stringify([
        { code: 'errPhrase.groupRange', args: { name: 'Hall' }, text: 'fallback' },
        { code: 'errPhrase.clientNamed', args: { name: 'PC01' }, text: 'fallback' },
      ]),
    }, 'fallback');
    expect(vipMsg).toContain('the address range of group "Hall", client "PC01"');

    const foreignMsg = textFromCode('storageErr.superCloneForeign.save', {
      mac: 'AA:BB:CC:DD:EE:FF',
      want: 'cfg-new',
      disk_code: 'errPhrase.bareSystemDisk',
      have_code: 'errPhrase.unknownSourceConfig',
      back_code: 'errPhrase.switchBackOriginalConfig',
    }, 'fallback');
    expect(foreignMsg).toContain('its system disk comes from');

    const cleanupMsg = textFromCode('apiErr.c1b11528c0', {
      a0: 'PC01', a1: '00:11:22:33:44:55', a2_code: 'errPhrase.thisNode',
      a3_code: 'errPhrase.act.deleteClient', a4_code: 'errPhrase.idOffline',
    }, 'fallback');
    expect(cleanupMsg).toContain('on this node has been cleaned up');

    const handoverMsg = textFromCode('ha.gate.handingOver', { node_code: 'errPhrase.peer' }, 'fallback');
    expect(handoverMsg).toContain('to the peer.');
  });
});
