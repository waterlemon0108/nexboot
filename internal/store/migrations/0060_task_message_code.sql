-- +goose Up
-- 任务进度和失败原因改成代码加参数。message、error 仍写中文，给旧记录和没有代码的界面用。
ALTER TABLE tasks ADD COLUMN message_code TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN message_args TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN error_code TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN error_args TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE tasks DROP COLUMN error_args;
ALTER TABLE tasks DROP COLUMN error_code;
ALTER TABLE tasks DROP COLUMN message_args;
ALTER TABLE tasks DROP COLUMN message_code;
