import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { StoreProvider, useStore } from '../store.jsx';
import { ConfirmProvider } from '../overlay.jsx';
import { fmtDateTimeSec } from '../../lib/format.js';
import { PageAlarms } from './alarms.jsx';
import { NotifPopover } from '../global-search.jsx';
import i18n from '../../i18n.js';

const alarm = (i, status = 'active') => ({ ID: `a${i}`, Severity: 'warn', Type: '复制滞后', Resource: `r${i}`, Value: 'v', Message: `m${i}`, Status: status, CreatedAt: '2026-09-30T13:00:00Z' });

function stub(all) {
  const listAlarms = vi.fn(async ({ status = '', page = 1, size = 50 } = {}) => {
    const rows = all.filter(a => !status || a.Status === status);
    return { items: rows.slice((page - 1) * size, page * size), total: rows.length, summary: { active: all.filter(a => a.Status === 'active').length, error: 0, warn: 0, info: 0 } };
  });
  vi.spyOn(api, 'listAlarms').mockImplementation(listAlarms);
  return listAlarms;
}

function RouteProbe() {
  const store = useStore();
  return <output aria-label="当前路由">{JSON.stringify(store.route)}</output>;
}
const renderPage = () => render(<StoreProvider><ConfirmProvider><PageAlarms/><RouteProbe/></ConfirmProvider></StoreProvider>);

describe('告警中心', () => {
  afterEach(() => vi.restoreAllMocks());

  it('表头和全部确认跟着语言走', async () => {
    await i18n.changeLanguage('en');
    stub([alarm(1)]);
    renderPage();
    expect(await screen.findByRole('columnheader', { name: 'First seen' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: '首次发现' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Acknowledge all' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '全部确认' })).toBeNull();
  });

  it('体检明细和复制滞后的后半句按当前语言显示', async () => {
    await i18n.changeLanguage('en');
    stub([
      {
        ...alarm(1), Type: '镜像体检',
        MessageCode: 'alarm.image.health_items',
        Message: '镜像 Win 体检有 1 项需要处理：未找到 BCD（\\Boot\\BCD 或 EFI 分区），可能由 iPXE 直接引导，建议试启动验证',
        MessageArgs: {
          name: 'Win', count: '1',
          problems: '未找到 BCD（\\Boot\\BCD 或 EFI 分区），可能由 iPXE 直接引导，建议试启动验证',
          clauses: JSON.stringify([{ code: 'health.item.bcd.missing', text: '未找到 BCD（\\Boot\\BCD 或 EFI 分区），可能由 iPXE 直接引导，建议试启动验证' }]),
        },
      },
      {
        ...alarm(2), Type: '复制滞后',
        MessageCode: 'alarm.replication.lag',
        Message: '目录复制滞后：对端 10.0.0.2 从未同步成功',
        MessageArgs: { target: '10.0.0.2', value: '从未同步成功', value_code: 'alarm.replication.never' },
      },
      {
        ...alarm(3), Type: '库与池不一致',
        MessageCode: 'alarm.consistency.missing_image',
        Message: '镜像「win11」的数据集不存在，该镜像已无法使用',
        MessageArgs: { name: 'win11' },
      },
    ]);
    renderPage();
    expect(await screen.findByText('Image Win has 1 items to handle: BCD was not found (\\Boot\\BCD or the EFI partition). iPXE may boot it directly. Try a boot to confirm')).toBeTruthy();
    expect(screen.getByText('Catalogue replication is behind: peer 10.0.0.2 never synced successfully')).toBeTruthy();
    expect(screen.getByText('The dataset for image "win11" is missing, so this image cannot be used')).toBeTruthy();
    expect(screen.getByText('Catalogue and pool differ')).toBeTruthy();
    expect(screen.queryByText(/从未同步成功/)).toBeNull();
    expect(screen.queryByText(/该镜像已无法使用/)).toBeNull();
  });

  it('有代码的告警按当前语言显示正文', async () => {
    await i18n.changeLanguage('en');
    stub([{ ...alarm(1), Type: '存储池将满', MessageCode: 'alarm.pool.capacity_high', MessageArgs: { pool: 'tank' }, Message: '存储池 tank 容量偏高' }]);
    renderPage();
    expect(await screen.findByText('Pool tank is running low on space')).toBeTruthy();
    expect(screen.getByText('Pool nearly full')).toBeTruthy();
    expect(screen.queryByText('存储池 tank 容量偏高')).toBeNull();
  });

  it('未恢复的机型告警可直达适配，按稳定 ID 传递配置和客户机且不提交任务', async () => {
    const ModelAdapt = { ProfileID: 'h-2', ConfigID: 'c-2', TerminalID: 't-22' };
    stub([{ ...alarm(1), ModelAdapt }, { ...alarm(2, 'acknowledged'), ModelAdapt }, { ...alarm(3, 'recovered'), ModelAdapt }, alarm(4)]);
    const adapt = vi.spyOn(api, 'adaptModel').mockResolvedValue({});
    renderPage();
    await screen.findByText('m1');
    expect(screen.getAllByRole('button', { name: '完整适配' })).toHaveLength(2);
    await userEvent.click(within(screen.getByText('m1').closest('tr')).getByRole('button', { name: '完整适配' }));
    expect(JSON.parse(screen.getByLabelText('当前路由').textContent)).toEqual({ page: 'models', params: { profileId: 'h-2', adapt: true, sourceConfigId: 'c-2', sourceTerminalId: 't-22' } });
    expect(adapt).not.toHaveBeenCalled();
  });

  it('默认每页 10 条，能翻页', async () => {
    const listAlarms = stub(Array.from({ length: 12 }, (_, i) => alarm(i)));
    renderPage();
    expect(await screen.findByText('共 12 条')).toBeTruthy();
    expect(listAlarms).toHaveBeenCalledWith(expect.objectContaining({ page: 1, size: 10 }));
    await userEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('m10')).toBeTruthy();
  });

  it('首次发现时间不随巡检更新而变成新故障', async () => {
    stub([{ ...alarm(1), UpdatedAt: '2026-10-08T01:20:00Z' }]);
    renderPage();
    const row = (await screen.findByText('m1')).closest('tr');
    expect(screen.getByRole('columnheader', { name: '首次发现' })).toBeTruthy();
    expect(within(row).getByText(fmtDateTimeSec('2026-09-30T13:00:00Z'))).toBeTruthy();
    expect(within(row).queryByText(fmtDateTimeSec('2026-10-08T01:20:00Z'))).toBeNull();
  });

  it('全部确认覆盖所有活动告警，不止当前页', async () => {
    const all = Array.from({ length: 12 }, (_, i) => alarm(i));
    stub(all);
    const ackAlarm = vi.fn(async (id) => { all.find(a => a.ID === id).Status = 'acknowledged'; });
    vi.spyOn(api, 'ackAlarm').mockImplementation(ackAlarm);
    renderPage();
    await screen.findByText('共 12 条');
    await userEvent.click(screen.getByRole('button', { name: /全部确认/ }));
    await waitFor(() => expect(ackAlarm).toHaveBeenCalledTimes(12));
  });

  it('勾选后在上方批量删除，先确认；行内不再有删除按钮', async () => {
    stub([alarm(1), alarm(2), alarm(3)]);
    const deleteAlarm = vi.fn(async () => null);
    vi.spyOn(api, 'deleteAlarm').mockImplementation(deleteAlarm);
    renderPage();
    await screen.findByText('m1');
    expect(screen.queryByRole('button', { name: /删除告警/ })).toBeNull();
    const del = screen.getByRole('button', { name: /删除所选/ });
    expect(del.disabled).toBe(true);
    await userEvent.click(screen.getByLabelText('选择告警 r1'));
    await userEvent.click(screen.getByLabelText('选择告警 r3'));
    await userEvent.click(screen.getByRole('button', { name: /删除所选/ }));
    const dialog = (await screen.findByText(/删除 2 条告警/)).closest('.card');
    await userEvent.click(within(dialog).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(deleteAlarm.mock.calls.map(c => c[0])).toEqual(['a1', 'a3']));
  });

  it('表头勾选只选当前页', async () => {
    stub(Array.from({ length: 12 }, (_, i) => alarm(i)));
    renderPage();
    await screen.findByText('共 12 条');
    await userEvent.click(screen.getByLabelText('选择本页全部告警'));
    expect(screen.getByRole('button', { name: /删除所选/ }).textContent).toContain('10');
  });

  it('已确认和已恢复都带勾', async () => {
    stub([alarm(1, 'acknowledged'), alarm(2, 'recovered')]);
    renderPage();
    const ack = (await screen.findByText('已确认', { selector: 'td .chip' })).closest('.chip');
    const rec = screen.getByText('已恢复', { selector: 'td .chip' }).closest('.chip');
    expect(ack.querySelector('svg')).toBeTruthy();
    expect(rec.querySelector('svg')).toBeTruthy();
  });

  it('英文模式下通知中心中的镜像组在线路数与保留还原点数按参数翻译', async () => {
    await i18n.changeLanguage('en');
    try {
      stub([
        {
          ...alarm(1),
          Type: '镜像组降级',
          Resource: 'data/mirror-0',
          Value: '1/2 在线',
          MessageCode: 'alarm.pool.mirror',
          MessageArgs: { pool: 'data', group: 'mirror-0', online: '1', total: '2', disks: '/dev/sdb OFFLINE', value_code: 'alarm.value.mirrorOnline' },
        },
        {
          ...alarm(2),
          Type: '保留的目录副本',
          Resource: 'data/nd/win11-diverged-1',
          Value: '3 个还原点',
          MessageCode: 'alarm.preserved',
          MessageArgs: { node: '10.0.0.2', dataset: 'data/nd/win11-diverged-1', points: '3', size: '12.0 GiB', value_code: 'alarm.value.points' },
        },
      ]);
      render(<StoreProvider><ConfirmProvider><NotifPopover open={true} onClose={() => {}}/></ConfirmProvider></StoreProvider>);
      expect(await screen.findByText(/1\/2 online/)).toBeTruthy();
      expect(screen.getByText(/3 restore points/)).toBeTruthy();
      expect(screen.queryByText(/在线|个还原点/)).toBeNull();
    } finally {
      await i18n.changeLanguage('zh-CN');
    }
  });

  it('无目标引用的进行中任务在切换语言后立即刷新通知文本', async () => {
    await i18n.changeLanguage('zh-CN');
    try {
      stub([]);
      vi.spyOn(api, 'listTasks').mockResolvedValue({
        items: [{
          ID: 'tk-live',
          Type: 'import_image',
          Status: 'running',
          Progress: 10,
          TargetRef: '',
          Message: '准备导入',
          MessageCode: 'taskMsg.import.prepare',
          CreatedAt: '2026-09-30T13:00:00Z',
        }],
        total: 1,
      });
      render(<StoreProvider><ConfirmProvider><NotifPopover open={true} onClose={() => {}}/></ConfirmProvider></StoreProvider>);
      expect(await screen.findByText(/准备导入/)).toBeTruthy();
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(await screen.findByText(/Preparing import/)).toBeTruthy();
      expect(screen.queryByText(/准备导入/)).toBeNull();
    } finally {
      await i18n.changeLanguage('zh-CN');
    }
  });
});
