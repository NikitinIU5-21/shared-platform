-- Shared Platform CRM Core v0.1 MySQL migration.
-- Apply once per application database through the normal migration runner.
-- Schema only: no workspace scope rows, accounts, or personal data are inserted.

-- Source: packages/crm-core/schema/mysql.sql
CREATE TABLE IF NOT EXISTS crm_contacts (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 display_name varchar(8192) CHARACTER SET utf8mb4 NOT NULL,
 status varchar(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK (status IN ('active','archived')),
 revision bigint unsigned NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at datetime(3) NOT NULL,
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id)
) ENGINE=InnoDB;

-- Source: packages/crm-core/schema/mysql-audit.sql
CREATE TABLE IF NOT EXISTS crm_contact_audit (
 event_id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK(action IN ('contact.create','contact.update','contact.archive','contact.restore')),
 revision bigint unsigned NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY crm_audit_revision(application_id,workspace_id,contact_id,revision)
) ENGINE=InnoDB;

-- Source: packages/crm-core/schema/mysql-contact-points.sql
CREATE TABLE IF NOT EXISTS crm_contact_points (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 point_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 kind varchar(16) NOT NULL CHECK (kind IN ('email','phone','telegram','max','other','displayName')),
 envelope json NOT NULL,
 verification_state varchar(16) NOT NULL DEFAULT 'unverified' CHECK (verification_state IN ('unverified','verified')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at datetime(3) NOT NULL,
 updated_at datetime(3) NOT NULL,
 KEY crm_contact_points_contact_idx (application_id,workspace_id,contact_id),
 PRIMARY KEY(application_id,workspace_id,point_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- Source: packages/crm-core/schema/mysql-contact-point-audit.sql
CREATE TABLE IF NOT EXISTS crm_contact_point_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 point_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(32) NOT NULL CHECK (action IN ('contactPoint.create','contactPoint.update','contactPoint.verify')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,point_id,revision)
) ENGINE=InnoDB;

-- Source: packages/crm-core/schema/mysql-account-links.sql
CREATE TABLE IF NOT EXISTS crm_account_links (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 account_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 evidence_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 linked_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id),
 UNIQUE(application_id,workspace_id,account_id),
 UNIQUE(application_id,evidence_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id) ON DELETE RESTRICT
);

-- Source: packages/crm-core/schema/mysql-assignments.sql
CREATE TABLE IF NOT EXISTS crm_staff_memberships (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 staff_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 active boolean NOT NULL,
 PRIMARY KEY(application_id,workspace_id,staff_id)
);
CREATE TABLE IF NOT EXISTS crm_contact_assignments (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 assignee_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,assignee_id) REFERENCES crm_staff_memberships(application_id,workspace_id,staff_id)
);
CREATE TABLE IF NOT EXISTS crm_assignment_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 assignee_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id,revision)
);

-- Source: packages/crm-core/schema/mysql-pipelines.sql
CREATE TABLE IF NOT EXISTS crm_pipelines (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 title varchar(200) NOT NULL,
 active boolean NOT NULL,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(application_id,workspace_id,pipeline_id)
);
CREATE TABLE IF NOT EXISTS crm_pipeline_stages (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 title varchar(200) NOT NULL,
 position integer NOT NULL CHECK (position>=0),
 outcome varchar(8) NOT NULL CHECK (outcome IN ('open','won','lost')),
 active boolean NOT NULL,
 PRIMARY KEY(application_id,workspace_id,pipeline_id,stage_id),
 FOREIGN KEY(application_id,workspace_id,pipeline_id) REFERENCES crm_pipelines(application_id,workspace_id,pipeline_id)
);
CREATE TABLE IF NOT EXISTS crm_deals (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 deal_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,deal_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,pipeline_id,stage_id) REFERENCES crm_pipeline_stages(application_id,workspace_id,pipeline_id,stage_id)
);

-- Source: packages/crm-core/schema/mysql-deal-audit.sql
CREATE TABLE IF NOT EXISTS crm_deal_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 deal_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 previous_stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
 stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(16) NOT NULL CHECK (action IN ('deal.create','deal.move')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,deal_id,revision),
 FOREIGN KEY(application_id,workspace_id,deal_id) REFERENCES crm_deals(application_id,workspace_id,deal_id),
 CHECK ((action='deal.create' AND previous_stage_id IS NULL AND revision=1) OR (action='deal.move' AND previous_stage_id IS NOT NULL AND revision>1))
);

-- Source: packages/crm-core/schema/mysql-pipeline-audit.sql
CREATE TABLE IF NOT EXISTS crm_pipeline_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(24) NOT NULL CHECK (action IN ('pipeline.create','pipeline.update')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,pipeline_id,revision),
 FOREIGN KEY(application_id,workspace_id,pipeline_id) REFERENCES crm_pipelines(application_id,workspace_id,pipeline_id)
);

-- Source: packages/crm-core/schema/mysql-activities.sql
CREATE TABLE IF NOT EXISTS crm_activities (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 activity_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 kind varchar(16) NOT NULL CHECK (kind IN ('call','meeting','message','note')),
 envelope json NOT NULL,
 occurred_at datetime(3) NOT NULL,
 recorded_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,activity_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id)
);

-- Source: packages/crm-core/schema/mysql-tasks.sql
CREATE TABLE IF NOT EXISTS crm_tasks (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 assignee_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 envelope json NOT NULL,
 status varchar(16) NOT NULL CHECK (status IN ('open','completed','cancelled')),
 due_at datetime(3) NOT NULL,
 reminder_at datetime(3),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at datetime(3) NOT NULL,
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,task_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,assignee_id) REFERENCES crm_staff_memberships(application_id,workspace_id,staff_id),
 CHECK (reminder_at IS NULL OR reminder_at <= due_at)
);

-- Source: packages/crm-core/schema/mysql-task-audit.sql
CREATE TABLE IF NOT EXISTS crm_task_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(24) NOT NULL CHECK (action IN ('task.create','task.update','task.complete','task.cancel')),
 status varchar(16) NOT NULL CHECK (status IN ('open','completed','cancelled')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,task_id,revision),
 FOREIGN KEY(application_id,workspace_id,task_id) REFERENCES crm_tasks(application_id,workspace_id,task_id),
 CHECK ((action='task.create' AND revision=1 AND status='open') OR (revision>1 AND ((action='task.update' AND status='open') OR (action='task.complete' AND status='completed') OR (action='task.cancel' AND status='cancelled'))))
);

-- Source: packages/crm-core/schema/mysql-task-reminders.sql
CREATE TABLE IF NOT EXISTS crm_task_reminders (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_revision bigint NOT NULL CHECK (task_revision BETWEEN 1 AND 9007199254740991),
 assignee_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 scheduled_at datetime(3) NOT NULL,
 state varchar(16) NOT NULL CHECK (state IN ('pending','queued','cancelled')),
 queued_at datetime(3),
 PRIMARY KEY(application_id,workspace_id,task_id,task_revision),
 FOREIGN KEY(application_id,workspace_id,task_id) REFERENCES crm_tasks(application_id,workspace_id,task_id),
 CHECK ((state='queued' AND queued_at IS NOT NULL) OR (state<>'queued' AND queued_at IS NULL))
);
