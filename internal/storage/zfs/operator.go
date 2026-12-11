package zfs

import (
	"encoding/json"
	"errors"
	"strings"

	"github.com/tianwei/diskless/internal/storage"
)

// Failure 是操作者能照着做的失败说明，外加界面用的翻译键。
type Failure struct {
	Code    string
	Message string
	Args    map[string]string
}

// OperatorMessage 把存储失败翻译成操作者能照着做的话。
// 异步任务失败记录的是它而不是 zfs 原始输出：原文按池路径点名数据集、引用失败的 argv，
// 有时还附整段 usage，对按按钮的人没有用。原始错误仍写进日志。
func OperatorMessage(err error) string {
	if err == nil {
		return ""
	}
	if detail, ok := OperatorDetail(err); ok {
		return detail.Message
	}
	return err.Error()
}

// EmbedFailure 把 OperatorMessage 和（若有的）翻译键、子参数写入 args，供前端按当前语言展开。
func EmbedFailure(args map[string]string, key string, err error) {
	if args == nil || key == "" || err == nil {
		return
	}
	args[key] = OperatorMessage(err)
	if detail, ok := OperatorDetail(err); ok && detail.Code != "" {
		args[key+"_code"] = detail.Code
		if len(detail.Args) > 0 {
			if raw, merr := json.Marshal(detail.Args); merr == nil {
				args[key+"_args"] = string(raw)
			}
		}
		return
	}
	var coded interface {
		ErrorCode() string
		ErrorArgs() map[string]string
	}
	if errors.As(err, &coded) && coded.ErrorCode() != "" {
		args[key+"_code"] = coded.ErrorCode()
		if sub := coded.ErrorArgs(); len(sub) > 0 {
			if raw, merr := json.Marshal(sub); merr == nil {
				args[key+"_args"] = string(raw)
			}
		}
	}
}

// OperatorDetail 与 OperatorMessage 同一句话，并带上稳定的翻译键。非命令错误没有键。
func OperatorDetail(err error) (Failure, bool) {
	if err == nil {
		return Failure{}, false
	}
	var cmdErr storage.CommandError
	if !errors.As(err, &cmdErr) {
		return Failure{}, false
	}
	switch {
	case IsBusy(err):
		return Failure{Code: "taskErr.zfs.busy", Message: "存储对象正被占用（客户机正在使用，或正在向备机复制），请稍后重试"}, true
	case IsNotExist(err):
		return Failure{Code: "taskErr.zfs.notExist", Message: "操作所需的数据集或快照不存在，可能已被删除，或上一步操作没有完成"}, true
	case IsExists(err):
		return Failure{Code: "taskErr.zfs.exists", Message: "目标已存在，可能上一次操作已经完成"}, true
	case IsNotClone(err):
		return Failure{Code: "taskErr.zfs.notClone", Message: "该数据集已经是链的根，无需再次提升"}, true
	case strings.Contains(cmdErr.Output, "dependent clones"):
		return Failure{Code: "taskErr.zfs.dependents", Message: "还有派生对象依赖它，请先删除那些派生的配置或客户机克隆"}, true
	case strings.Contains(cmdErr.Output, "conflicting snapshot"):
		return Failure{Code: "taskErr.zfs.snapshotConflict", Message: "存在同名快照冲突，请先合并或删除重名的还原点"}, true
	case strings.Contains(cmdErr.Output, "out of space"),
		strings.Contains(cmdErr.Output, "quota exceeded"):
		return Failure{Code: "taskErr.zfs.noSpace", Message: "存储池空间不足"}, true
	case strings.Contains(cmdErr.Output, "exists and is not empty"):
		dir := "目标目录"
		if _, rest, ok := strings.Cut(cmdErr.Output, "mountpoint '"); ok {
			if d, _, ok := strings.Cut(rest, "'"); ok {
				dir = d
			}
		}
		return Failure{Code: "taskErr.zfs.mountNotEmpty", Message: "挂载目录 " + dir + " 已存在且不为空，请换一个池名，或先清空该目录", Args: map[string]string{"dir": dir}}, true
	case strings.Contains(cmdErr.Output, "name is reserved"):
		return Failure{Code: "taskErr.zfs.nameReserved", Message: "这个名字是 ZFS 保留名（mirror / raidz / draid / spare 开头及 log），请换一个"}, true
	}
	line := firstLine(cmdErr.Output)
	return Failure{Code: "taskErr.zfs.failed", Message: "存储操作失败：" + line, Args: map[string]string{"line": line}}, true
}

// firstLine 只保留 zfs 开头那句，丢掉有时附带的 usage 横幅。
func firstLine(output string) string {
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "usage:") {
			continue
		}
		return line
	}
	return strings.TrimSpace(output)
}
