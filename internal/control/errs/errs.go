package errs

import (
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/tianwei/diskless/internal/store"
)

// 错误类别对控制层错误分类，传输层无需认识具体哨兵错误即可把任意服务错误映射为状态码。
var (
	ErrNotFound     = errors.New("not found")
	ErrConflict     = errors.New("conflict")
	ErrInvalid      = errors.New("invalid request")
	ErrUnauthorized = errors.New("unauthorized")
	ErrForbidden    = errors.New("forbidden")
)

// kindError 是带类别、消息不变的哨兵错误：errors.Is 既能匹配哨兵值本身（可比较），也能匹配其类别（经 Is 方法）。
// code 只在没有参数时放这里。带参数的句子走 withCode，避免把 map 放进可比较的哨兵。
type kindError struct {
	msg  string
	kind error
	code string
}

func (e kindError) Error() string                { return e.msg }
func (e kindError) Is(target error) bool         { return target == e.kind }
func (e kindError) ErrorCode() string            { return e.code }
func (e kindError) ErrorArgs() map[string]string { return nil }

func NotFound(msg string) error     { return kindError{msg: msg, kind: ErrNotFound} }
func Conflict(msg string) error     { return kindError{msg: msg, kind: ErrConflict} }
func Invalid(msg string) error      { return kindError{msg: msg, kind: ErrInvalid} }
func Unauthorized(msg string) error { return kindError{msg: msg, kind: ErrUnauthorized} }

// Code 取出错误携带的翻译键和参数；没有键时返回空串。
func Code(err error) (string, map[string]string) {
	if err == nil {
		return "", nil
	}
	var coded interface {
		ErrorCode() string
		ErrorArgs() map[string]string
	}
	if errors.As(err, &coded) && coded.ErrorCode() != "" {
		return coded.ErrorCode(), coded.ErrorArgs()
	}
	return "", nil
}

// EmbedArg 把子错误的原文和（若有的）翻译键、子参数一并写入 args，供前端按当前语言递归展开。
func EmbedArg(args map[string]string, key string, err error) {
	if args == nil || key == "" || err == nil {
		return
	}
	args[key] = err.Error()
	code, sub := Code(err)
	if code == "" {
		return
	}
	args[key+"_code"] = code
	if len(sub) > 0 {
		if raw, merr := json.Marshal(sub); merr == nil {
			args[key+"_args"] = string(raw)
		}
	}
}

// ErrArgs 为单子错误参数构造带嵌套翻译键的参数表。
func ErrArgs(key string, err error) map[string]string {
	args := make(map[string]string, 3)
	EmbedArg(args, key, err)
	return args
}

// AsInvalid 把另一层的失败改记成请求错误，并沿用它已有的翻译键。没有键时仍是纯文本。
func AsInvalid(err error) error {
	if err == nil {
		return nil
	}
	out := Invalid(err.Error())
	if code, args := Code(err); code != "" {
		return Tag(out, code, args)
	}
	return out
}

// marked 给 errors.New 这类哨兵加上翻译键。没有 map，所以仍然可比较，errors.Is 和 map 键都不受影响。
type marked struct {
	error
	code string
}

func (e marked) Unwrap() error                { return e.error }
func (e marked) ErrorCode() string            { return e.code }
func (e marked) ErrorArgs() map[string]string { return nil }

// Tag 给已有错误加上翻译键。没有参数时，kindError 只多一个字符串字段，其它哨兵包成 marked，两者都可比较。
// 有参数时包一层 withCode。Error() 始终是内层原文。
func Tag(err error, code string, args map[string]string) error {
	if err == nil || code == "" {
		return err
	}
	if len(args) == 0 {
		if k, ok := err.(kindError); ok {
			k.code = code
			return k
		}
		return marked{error: err, code: code}
	}
	return Coded(err, code, args)
}

// withCode 包在原错误外面，带上翻译键。Error() 仍是内层的中文。kindError 保持可比较，errors.Is 对具体哨兵值才对得上。
type withCode struct {
	error
	code string
	args map[string]string
}

func (e withCode) Unwrap() error                { return e.error }
func (e withCode) ErrorCode() string            { return e.code }
func (e withCode) ErrorArgs() map[string]string { return e.args }

// Coded 给一个已有错误加上翻译键。没有键的错误不要包这层，传输层会继续回纯文本。
func Coded(err error, code string, args map[string]string) error {
	return withCode{error: err, code: code, args: args}
}

// Part 是一句可以单独翻译的话。一句错误里有好几句时，传输层把它们一起交出去。
type Part struct {
	Code string            `json:"code"`
	Args map[string]string `json:"args"`
}

// IsNotFound 判断 err 是否表示「引用的实体不存在」，不论来自哪一层：控制层哨兵、store 哨兵，或漏掉包装的 sql.ErrNoRows。
func IsNotFound(err error) bool {
	return errors.Is(err, ErrNotFound) || errors.Is(err, store.ErrNotFound) || errors.Is(err, sql.ErrNoRows)
}
