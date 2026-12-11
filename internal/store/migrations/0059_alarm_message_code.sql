-- +goose Up
-- 告警正文改成代码加参数，界面按当前语言组句。message 仍写中文，给旧界面和没有代码的记录用。
ALTER TABLE alarms ADD COLUMN message_code TEXT NOT NULL DEFAULT '';
ALTER TABLE alarms ADD COLUMN message_args TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE alarms DROP COLUMN message_args;
ALTER TABLE alarms DROP COLUMN message_code;
