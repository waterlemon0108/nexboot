package identity

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/tianwei/diskless/internal/control/errs"
	"github.com/tianwei/diskless/internal/winreg"
)

type templateFileEntry struct {
	Vendor         string `json:"vendor"`
	Device         string `json:"device"`
	Manufacturer   string `json:"manufacturer"`
	InstancePrefix string `json:"instance_prefix"`
	SuffixRule     string `json:"suffix_rule"`
	RegFile        string `json:"reg_file"`
	BuiltinDriver  bool   `json:"builtin_driver"`
	DriverHWID     string `json:"driver_hwid"`
	Generate       bool   `json:"generate"`
}

var pciID = regexp.MustCompile(`^[0-9a-f]{4}$`)

// LoadTemplates 读允许名单文件：JSON 数组，reg_file 相对该文件所在目录。
// 任何一条不合法就整体拒绝，调用方应按「名单为空」继续运行，机器照旧按适配记录开机。
func LoadTemplates(path string) ([]TemplateEntry, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var list []templateFileEntry
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, errs.Tag(fmt.Errorf("网卡模板名单不是有效的 JSON：%w", err), "apiErr.4ac6c3f23b", map[string]string{"a0": fmt.Sprintf("%s", err)})
	}
	out := make([]TemplateEntry, 0, len(list))
	for i, f := range list {
		e := TemplateEntry{Vendor: strings.ToLower(f.Vendor), Device: strings.ToLower(f.Device), Manufacturer: f.Manufacturer, InstancePrefix: f.InstancePrefix, SuffixRule: f.SuffixRule, BuiltinDriver: f.BuiltinDriver, DriverHWID: f.DriverHWID}
		at := fmt.Sprintf("网卡模板名单第 %d 条", i+1)
		atArgs := func() map[string]string {
			return map[string]string{"a0": at, "a0_code": "errPhrase.templateAt", "a0_args": fmt.Sprintf(`{"n":"%d"}`, i+1)}
		}
		if !pciID.MatchString(e.Vendor) || !pciID.MatchString(e.Device) {
			return nil, errs.Tag(fmt.Errorf("%s：vendor/device 必须是 4 位十六进制", at), "apiErr.b9b3d709de", atArgs())
		}
		if e.SuffixRule != "" && e.SuffixRule != SuffixVMwareMAC {
			args := atArgs()
			args["a1"] = fmt.Sprintf("%q", e.SuffixRule)
			return nil, errs.Tag(fmt.Errorf("%s：不认识的 suffix_rule %q", at, e.SuffixRule), "apiErr.edf206b279", args)
		}
		if e.SuffixRule != "" && !strings.HasSuffix(e.InstancePrefix, `\`) {
			return nil, errs.Tag(fmt.Errorf("%s：instance_prefix 必须以反斜杠结尾", at), "apiErr.075e59a5ad", atArgs())
		}
		if f.RegFile == "" {
			if !f.Generate {
				return nil, errs.Tag(fmt.Errorf("%s：缺少 reg_file", at), "apiErr.bee9c8bfd1", atArgs())
			}
			e.Generate = true
			if !e.BuiltinDriver && e.DriverHWID == "" {
				e.BuiltinDriver = true
			}
		} else {
			reg, err := os.ReadFile(filepath.Join(filepath.Dir(path), filepath.Clean(f.RegFile)))
			if err != nil {
				args := atArgs()
				errs.EmbedArg(args, "a1", err)
				return nil, errs.Tag(fmt.Errorf("%s：%w", at, err), "apiErr.231eeecf28", args)
			}
			e.Reg = string(reg)

			// 用一组示例参数试渲染，模板越界或有未知占位符时在启动时就暴露。
			if _, err := winreg.RenderTemplate(e.Reg, winreg.TemplateParams{Instance: `PCI\VEN_` + strings.ToUpper(e.Vendor) + `&DEV_` + strings.ToUpper(e.Device) + `\X1`, GUID: "{00000000-0000-0000-0000-000000000000}", MAC: "001122334455", ControlSet: "ControlSet001", ClassKey: "0000"}); err != nil {
				args := atArgs()
				errs.EmbedArg(args, "a1", err)
				return nil, errs.Tag(fmt.Errorf("%s：%w", at, err), "apiErr.231eeecf28", args)
			}
		}
		if !e.BuiltinDriver && e.DriverHWID == "" {
			return nil, errs.Tag(fmt.Errorf("%s：驱动不随系统自带时必须写 driver_hwid", at), "apiErr.df606e985f", atArgs())
		}
		out = append(out, e)
	}
	return out, nil
}
