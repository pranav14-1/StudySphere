"""Hardening: normalized roles, unique memberships, indexes, ingestion + citation metadata

Revision ID: b7e4c1d2a9f0
Revises: fbd588a49095
Create Date: 2026-12-04 12:00:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7e4c1d2a9f0"
down_revision: Union[str, Sequence[str], None] = "fbd588a49095"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Roles: one spelling everywhere.
    op.execute("UPDATE workspace_members SET role = lower(coalesce(role, 'member'))")

    # Backfill owners from the first admin of each workspace.
    op.execute(
        """
        UPDATE workspaces w SET owner_id = sub.user_id
        FROM (
            SELECT DISTINCT ON (workspace_id) workspace_id, user_id
            FROM workspace_members WHERE role = 'admin' ORDER BY workspace_id, id
        ) sub
        WHERE w.owner_id IS NULL AND sub.workspace_id = w.id
        """
    )

    # One membership per (workspace, user).
    op.execute(
        """
        DELETE FROM workspace_members a USING workspace_members b
        WHERE a.workspace_id = b.workspace_id AND a.user_id = b.user_id AND a.id > b.id
        """
    )
    op.create_unique_constraint("uq_workspace_member", "workspace_members", ["workspace_id", "user_id"])
    op.create_index("ix_workspace_members_user_id", "workspace_members", ["user_id"])

    # Invite codes are now 8 random characters.
    op.alter_column("workspaces", "invite_code", type_=sa.String(16), existing_type=sa.String(6))

    # Ingestion metadata.
    op.add_column("resources", sa.Column("size_bytes", sa.Integer(), nullable=True))
    op.add_column("resources", sa.Column("chunk_count", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("resources", sa.Column("error", sa.String(), nullable=True))
    op.create_index("ix_resources_workspace_id", "resources", ["workspace_id"])
    op.execute(
        "UPDATE resources r SET chunk_count = c.n FROM "
        "(SELECT resource_id, count(*) AS n FROM document_chunks GROUP BY resource_id) c "
        "WHERE c.resource_id = r.id"
    )
    # Anything stuck mid-processing is re-queued on next startup.
    op.execute("UPDATE resources SET status = 'PENDING' WHERE status IN ('EXTRACTING', 'INDEXING')")

    # FK index: makes cascade deletes and per-document lookups fast.
    op.create_index("ix_document_chunks_resource_id", "document_chunks", ["resource_id"])

    # Citations stored with answers.
    op.add_column("chat_messages", sa.Column("sources", postgresql.JSONB(), nullable=True))
    op.create_index("ix_chat_messages_workspace_id_id", "chat_messages", ["workspace_id", "id"])
    op.add_column("semantic_cache", sa.Column("sources", postgresql.JSONB(), nullable=True))
    # Old cache entries were keyed on raw (possibly context-dependent) questions.
    op.execute("DELETE FROM semantic_cache")


def downgrade() -> None:
    op.drop_column("semantic_cache", "sources")
    op.drop_index("ix_chat_messages_workspace_id_id", table_name="chat_messages")
    op.drop_column("chat_messages", "sources")
    op.drop_index("ix_document_chunks_resource_id", table_name="document_chunks")
    op.drop_index("ix_resources_workspace_id", table_name="resources")
    op.drop_column("resources", "error")
    op.drop_column("resources", "chunk_count")
    op.drop_column("resources", "size_bytes")
    op.alter_column("workspaces", "invite_code", type_=sa.String(6), existing_type=sa.String(16))
    op.drop_index("ix_workspace_members_user_id", table_name="workspace_members")
    op.drop_constraint("uq_workspace_member", "workspace_members", type_="unique")
