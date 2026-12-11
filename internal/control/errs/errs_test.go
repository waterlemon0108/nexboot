package errs

import (
	"errors"
	"fmt"
	"testing"
)

func TestTagKeepsSentinelComparable(t *testing.T) {
	sentinel := Tag(Invalid("存储池名称必填"), "poolErr.nameRequired", nil)
	if !errors.Is(sentinel, sentinel) {
		t.Fatal("tagged sentinel must match itself")
	}
	if !errors.Is(sentinel, ErrInvalid) {
		t.Fatal("tagged sentinel must keep its kind")
	}
	if errors.Is(sentinel, ErrConflict) {
		t.Fatal("tagged sentinel must not match another kind")
	}
	if sentinel.Error() != "存储池名称必填" {
		t.Fatalf("message changed: %q", sentinel.Error())
	}
	var coded interface {
		ErrorCode() string
		ErrorArgs() map[string]string
	}
	if !errors.As(sentinel, &coded) || coded.ErrorCode() != "poolErr.nameRequired" || coded.ErrorArgs() != nil {
		t.Fatalf("code = %#v", coded)
	}
	m := map[error]bool{sentinel: true}
	if !m[sentinel] {
		t.Fatal("tagged sentinel must stay comparable")
	}
}

func TestTagPlainSentinelStaysComparable(t *testing.T) {
	sentinel := Tag(errors.New("备机还没有跟上"), "volumes.sync.behind", nil)
	if !errors.Is(sentinel, sentinel) {
		t.Fatal("plain sentinel must match itself")
	}
	if errors.Is(sentinel, ErrInvalid) {
		t.Fatal("plain sentinel must not become a request error")
	}
	wrapped := fmt.Errorf("外层: %w", sentinel)
	if !errors.Is(wrapped, sentinel) {
		t.Fatal("wrapped plain sentinel must still match")
	}
	if sentinel.Error() != "备机还没有跟上" {
		t.Fatalf("message changed: %q", sentinel.Error())
	}
	m := map[error]bool{sentinel: true}
	if !m[sentinel] {
		t.Fatal("plain sentinel must stay comparable")
	}
}

func TestAsInvalidKeepsInnerCode(t *testing.T) {
	inner := Tag(Conflict("镜像正在导入"), "imageErr.importing", nil)
	err := AsInvalid(inner)
	if !errors.Is(err, ErrInvalid) {
		t.Fatal("wrapped failure must be invalid")
	}
	if err.Error() != "镜像正在导入" {
		t.Fatalf("message changed: %q", err.Error())
	}
	var coded interface{ ErrorCode() string }
	if !errors.As(err, &coded) || coded.ErrorCode() != "imageErr.importing" {
		t.Fatal("inner code was dropped")
	}
	plain := AsInvalid(Conflict("没有键"))
	if plain.Error() != "没有键" || errors.As(plain, &coded) && coded.ErrorCode() != "" {
		t.Fatal("uncoded inner must stay plain")
	}
}

func TestTagWithArgsUnwrapsKind(t *testing.T) {
	err := Tag(Conflict(fmt.Sprintf("镜像「%s」正在导入", "win")), "imageErr.importing", map[string]string{"name": "win"})
	if !errors.Is(err, ErrConflict) {
		t.Fatal("args wrapper must keep the kind")
	}
	if err.Error() != "镜像「win」正在导入" {
		t.Fatalf("message changed: %q", err.Error())
	}
	var coded interface {
		ErrorCode() string
		ErrorArgs() map[string]string
	}
	if !errors.As(err, &coded) || coded.ErrorCode() != "imageErr.importing" || coded.ErrorArgs()["name"] != "win" {
		t.Fatalf("code = %#v args = %#v", coded, coded.ErrorArgs())
	}
}

func TestEmbedArgPreservesInnerCodeAndArgs(t *testing.T) {
	inner := Tag(fmt.Errorf("空间不足，至少需要 %d GiB", 14), "apiErr.dbf82fa0ac", map[string]string{"a0": "14"})
	args := ErrArgs("detail", inner)
	if args["detail"] != "空间不足，至少需要 14 GiB" {
		t.Fatalf("detail = %q", args["detail"])
	}
	if args["detail_code"] != "apiErr.dbf82fa0ac" {
		t.Fatalf("detail_code = %q", args["detail_code"])
	}
	if args["detail_args"] != `{"a0":"14"}` {
		t.Fatalf("detail_args = %q", args["detail_args"])
	}

	plain := ErrArgs("detail", errors.New("纯文本错误"))
	if plain["detail"] != "纯文本错误" || plain["detail_code"] != "" || plain["detail_args"] != "" {
		t.Fatalf("plain = %#v", plain)
	}
}
