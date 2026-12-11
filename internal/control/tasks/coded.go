package tasks

// codedError 让失败原因带着稳定的翻译键。Error() 仍是中文，旧界面和测试继续对得上。
type codedError struct {
	code string
	msg  string
	args map[string]string
}

func (e codedError) Error() string                { return e.msg }
func (e codedError) ErrorCode() string            { return e.code }
func (e codedError) ErrorArgs() map[string]string { return e.args }

// Coded 包一层带翻译键的错误。msg 必须是操作者看的中文原句。
func Coded(code, msg string, args map[string]string) error {
	return codedError{code: code, msg: msg, args: args}
}
