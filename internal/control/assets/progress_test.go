package assets

import (
	"testing"

	"github.com/tianwei/diskless/internal/domain"
)

func TestNoteProgressCodesKnownStorageStages(t *testing.T) {
	cases := []struct {
		message  string
		wantCode string
		wantArgs map[string]string
	}{
		{"准备导入", "taskMsg.import.prepare", nil},
		{"接收镜像流 42%", "taskMsg.import.receiveStream", map[string]string{"pct": "42"}},
		{"探测镜像", "taskMsg.import.probe", nil},
		{"创建卷", "taskMsg.import.createVol", nil},
		{"转换写入 65%", "taskMsg.import.convertWrite", map[string]string{"pct": "65"}},
		{"写入启动脚本", "taskMsg.import.bakeScript", nil},
		{"创建快照", "taskMsg.import.snapshot", nil},
		{"克隆默认配置", "taskMsg.import.cloneConfig", nil},
		{"创建配置快照", "taskMsg.import.configSnapshot", nil},
		{"准备", "taskMsg.blank.prepare", nil},
		{"分区", "taskMsg.blank.partition", nil},
		{"格式化 NTFS", "taskMsg.blank.format", map[string]string{"fs": "NTFS"}},
		{"准备复制", "taskMsg.copy.prepare", nil},
		{"复制数据", "taskMsg.copy.data", nil},
	}
	for _, tc := range cases {
		var task domain.Task
		noteProgress(&task, tc.message)
		if task.Message != tc.message || task.MessageCode != tc.wantCode {
			t.Fatalf("message=%q: got Message=%q Code=%q, want Code=%q", tc.message, task.Message, task.MessageCode, tc.wantCode)
		}
		for k, v := range tc.wantArgs {
			if task.MessageArgs[k] != v {
				t.Fatalf("message=%q: arg %s=%q, want %q", tc.message, k, task.MessageArgs[k], v)
			}
		}
	}
}
