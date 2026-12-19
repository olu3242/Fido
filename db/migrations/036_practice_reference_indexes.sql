-- Add covering indexes for B23 practice references without rewriting the already
-- applied 035 migration. Leading columns match the referenced foreign-key order.
create index matter_practice_template_fk_idx on matter_practice_data(firm_id,template_id);
create index matters_practice_workflow_fk_idx on matters(firm_id,workflow_template_id);
create index migration_workflow_fk_idx on migration_projects(workflow_template_id);
create index migration_tenant_workflow_fk_idx on migration_projects(firm_id,workflow_template_id);
-- This also covers the three-column matter_practice_data foreign key.
create index practice_values_record_fk_idx on practice_field_values(firm_id,matter_id,template_id,record_id);
create index practice_record_author_fk_idx on practice_records(created_by);
create index practice_relationship_from_fk_idx on practice_relationships(firm_id,matter_id,template_id,from_id);
create index practice_relationship_to_fk_idx on practice_relationships(firm_id,matter_id,template_id,to_id);
create index workflow_reviewer_fk_idx on workflow_templates(reviewed_by);
