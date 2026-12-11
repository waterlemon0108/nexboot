package assets

import (
	"strings"

	"github.com/tianwei/diskless/internal/domain"
)

// noteProgress 为存储层上报的固定阶段文案补上翻译码，同时原样保留中文 Message 供日志与旧客户端读取。
func noteProgress(t *domain.Task, message string) {
	switch message {
	case "准备导入":
		t.Note("taskMsg.import.prepare", message, nil)
		return
	case "探测镜像":
		t.Note("taskMsg.import.probe", message, nil)
		return
	case "创建卷":
		t.Note("taskMsg.import.createVol", message, nil)
		return
	case "写入启动脚本":
		t.Note("taskMsg.import.bakeScript", message, nil)
		return
	case "创建快照":
		t.Note("taskMsg.import.snapshot", message, nil)
		return
	case "克隆默认配置":
		t.Note("taskMsg.import.cloneConfig", message, nil)
		return
	case "创建配置快照":
		t.Note("taskMsg.import.configSnapshot", message, nil)
		return
	case "准备":
		t.Note("taskMsg.blank.prepare", message, nil)
		return
	case "分区":
		t.Note("taskMsg.blank.partition", message, nil)
		return
	case "准备复制":
		t.Note("taskMsg.copy.prepare", message, nil)
		return
	case "复制数据":
		t.Note("taskMsg.copy.data", message, nil)
		return
	}
	if pct, ok := cutPercentProgress(message, "接收镜像流 "); ok {
		t.Note("taskMsg.import.receiveStream", message, map[string]string{"pct": pct})
		return
	}
	if pct, ok := cutPercentProgress(message, "转换写入 "); ok {
		t.Note("taskMsg.import.convertWrite", message, map[string]string{"pct": pct})
		return
	}
	if fs, ok := strings.CutPrefix(message, "格式化 "); ok && fs != "" {
		t.Note("taskMsg.blank.format", message, map[string]string{"fs": fs})
		return
	}
	t.Note("", message, nil)
}

func cutPercentProgress(message, prefix string) (string, bool) {
	rest, ok := strings.CutPrefix(message, prefix)
	if !ok {
		return "", false
	}
	pct, ok := strings.CutSuffix(rest, "%")
	if !ok || pct == "" {
		return "", false
	}
	return pct, true
}
