export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      academic_asset_manifest: {
        Row: {
          course_id: string
          kind: string
          lesson_id: string
          locale: string
          path: string
          sha256: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          kind: string
          lesson_id: string
          locale: string
          path: string
          sha256: string
        }
        Update: {
          course_id?: string
          kind?: string
          lesson_id?: string
          locale?: string
          path?: string
          sha256?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_asset_manifest_course_id_lesson_id_locale_fkey"
            columns: ["course_id", "lesson_id", "locale"]
            isOneToOne: false
            referencedRelation: "academic_lesson_content"
            referencedColumns: ["course_id", "lesson_id", "locale"]
          },
        ]
      }
      academic_assistant_course_grants: {
        Row: {
          course_id: string
          entitlement_id: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          entitlement_id: string
        }
        Update: {
          course_id?: string
          entitlement_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_assistant_course_grants_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_assistant_policy: {
        Row: {
          course_id: string
          eg_month_minor: number
          eg_year_minor: number
          runtime_enabled: boolean
          sales_enabled: boolean
          usd_month_minor: number
          usd_year_minor: number
        }
        ComputedFields: never
        Insert: {
          course_id: string
          eg_month_minor: number
          eg_year_minor: number
          runtime_enabled?: boolean
          sales_enabled?: boolean
          usd_month_minor: number
          usd_year_minor: number
        }
        Update: {
          course_id?: string
          eg_month_minor?: number
          eg_year_minor?: number
          runtime_enabled?: boolean
          sales_enabled?: boolean
          usd_month_minor?: number
          usd_year_minor?: number
        }
        Relationships: [
          {
            foreignKeyName: "academic_assistant_policy_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: true
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_assistant_purchases: {
        Row: {
          course_id: string
          order_id: string
          surcharge_minor: number
        }
        ComputedFields: never
        Insert: {
          course_id: string
          order_id: string
          surcharge_minor: number
        }
        Update: {
          course_id?: string
          order_id?: string
          surcharge_minor?: number
        }
        Relationships: [
          {
            foreignKeyName: "academic_assistant_purchases_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_assistant_questions: {
        Row: {
          course_id: string
          created_at: string
          lesson_id: string
          locale: string
          period_key: string
          request_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          created_at?: string
          lesson_id: string
          locale: string
          period_key: string
          request_id: string
          user_id: string
        }
        Update: {
          course_id?: string
          created_at?: string
          lesson_id?: string
          locale?: string
          period_key?: string
          request_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_assistant_questions_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_content_course_grants: {
        Row: {
          course_id: string
          entitlement_id: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          entitlement_id: string
        }
        Update: {
          course_id?: string
          entitlement_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_content_course_grants_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_courses: {
        Row: {
          assistant_enabled: boolean
          assistant_review_enabled: boolean
          enabled: boolean
          id: string
          review_enabled: boolean
          titles: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          assistant_enabled?: boolean
          assistant_review_enabled?: boolean
          enabled?: boolean
          id: string
          review_enabled?: boolean
          titles: NonNullable<Json>
        }
        Update: {
          assistant_enabled?: boolean
          assistant_review_enabled?: boolean
          enabled?: boolean
          id?: string
          review_enabled?: boolean
          titles?: NonNullable<Json>
        }
        Relationships: []
      }
      academic_lesson_content: {
        Row: {
          approved: boolean
          course_id: string
          introductory: boolean
          lesson_id: string
          locale: string
          payload: NonNullable<Json>
          position: number
          source_sha256: string
          video_guid: string | null
          video_ready: boolean
        }
        ComputedFields: never
        Insert: {
          approved?: boolean
          course_id: string
          introductory?: boolean
          lesson_id: string
          locale: string
          payload: NonNullable<Json>
          position: number
          source_sha256: string
          video_guid?: string | null
          video_ready?: boolean
        }
        Update: {
          approved?: boolean
          course_id?: string
          introductory?: boolean
          lesson_id?: string
          locale?: string
          payload?: NonNullable<Json>
          position?: number
          source_sha256?: string
          video_guid?: string | null
          video_ready?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "academic_lesson_content_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_mail_outbox: {
        Row: {
          blocked: boolean
          claim_token: string | null
          created_at: string
          display_name: string | null
          first_attempt_at: string | null
          id: string
          invoice_id: string
          kind: string
          lease_until: string | null
          locale: string | null
          provider_email_id: string | null
          recipient: string
          subscription_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          first_attempt_at?: string | null
          id?: string
          invoice_id: string
          kind: string
          lease_until?: string | null
          locale?: string | null
          provider_email_id?: string | null
          recipient: string
          subscription_id: string
          user_id: string
        }
        Update: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          first_attempt_at?: string | null
          id?: string
          invoice_id?: string
          kind?: string
          lease_until?: string | null
          locale?: string | null
          provider_email_id?: string | null
          recipient?: string
          subscription_id?: string
          user_id?: string
        }
        Relationships: []
      }
      academic_progress: {
        Row: {
          course_id: string
          drafts: NonNullable<Json>
          lesson_id: string
          practice_submitted: boolean
          quiz_passed: boolean
          read: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          drafts?: NonNullable<Json>
          lesson_id: string
          practice_submitted?: boolean
          quiz_passed?: boolean
          read?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          course_id?: string
          drafts?: NonNullable<Json>
          lesson_id?: string
          practice_submitted?: boolean
          quiz_passed?: boolean
          read?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_progress_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      academic_rag_chunks: {
        Row: {
          content: string
          content_sha256: string
          content_version: string
          course_id: string
          embedding: string
          embedding_dimensions: number | null
          embedding_model: string | null
          lesson_id: string
          locale: string
          section_id: string
          source_sha256: string
        }
        ComputedFields: never
        Insert: {
          content: string
          content_sha256: string
          content_version: string
          course_id: string
          embedding: string
          embedding_dimensions?: number | null
          embedding_model?: string | null
          lesson_id: string
          locale: string
          section_id: string
          source_sha256: string
        }
        Update: {
          content?: string
          content_sha256?: string
          content_version?: string
          course_id?: string
          embedding?: string
          embedding_dimensions?: number | null
          embedding_model?: string | null
          lesson_id?: string
          locale?: string
          section_id?: string
          source_sha256?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_rag_chunks_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "academic_courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academic_rag_current_lesson_fk"
            columns: ["course_id", "lesson_id", "locale"]
            isOneToOne: false
            referencedRelation: "academic_lesson_content"
            referencedColumns: ["course_id", "lesson_id", "locale"]
          },
        ]
      }
      account_welcome_outbox: {
        Row: {
          blocked: boolean
          claim_token: string | null
          created_at: string
          display_name: string | null
          first_attempt_at: string | null
          lease_until: string | null
          preferred_locale: string | null
          provider_email_id: string | null
          recipient: string
          template_version: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          first_attempt_at?: string | null
          lease_until?: string | null
          preferred_locale?: string | null
          provider_email_id?: string | null
          recipient: string
          template_version?: number
          user_id: string
        }
        Update: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          first_attempt_at?: string | null
          lease_until?: string | null
          preferred_locale?: string | null
          provider_email_id?: string | null
          recipient?: string
          template_version?: number
          user_id?: string
        }
        Relationships: []
      }
      assistant_auto_attempts: {
        Row: {
          created_at: string
          job_id: string
          provider_reserved: boolean
          receipt: Json | null
          request_id: string
          scope_offset: number
          state: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          job_id: string
          provider_reserved?: boolean
          receipt?: Json | null
          request_id: string
          scope_offset: number
          state: string
        }
        Update: {
          created_at?: string
          job_id?: string
          provider_reserved?: boolean
          receipt?: Json | null
          request_id?: string
          scope_offset?: number
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_auto_attempts_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "assistant_auto_jobs"
            referencedColumns: ["job_id"]
          },
        ]
      }
      assistant_auto_jobs: {
        Row: {
          area: string
          card_id: string
          created_at: string
          error_code: string | null
          job_id: string
          lease_token: string | null
          lease_until: string | null
          manifest: NonNullable<Json>
          material: string
          next_offset: number
          provider_calls: number
          request_id: string | null
          scope_count: number
          state: string
        }
        ComputedFields: never
        Insert: {
          area: string
          card_id: string
          created_at?: string
          error_code?: string | null
          job_id: string
          lease_token?: string | null
          lease_until?: string | null
          manifest: NonNullable<Json>
          material: string
          next_offset?: number
          provider_calls?: number
          request_id?: string | null
          scope_count: number
          state: string
        }
        Update: {
          area?: string
          card_id?: string
          created_at?: string
          error_code?: string | null
          job_id?: string
          lease_token?: string | null
          lease_until?: string | null
          manifest?: NonNullable<Json>
          material?: string
          next_offset?: number
          provider_calls?: number
          request_id?: string | null
          scope_count?: number
          state?: string
        }
        Relationships: []
      }
      assistant_auto_policy: {
        Row: {
          enabled: boolean
          excluded_cards: NonNullable<Json>
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          excluded_cards?: NonNullable<Json>
          singleton?: boolean
        }
        Update: {
          enabled?: boolean
          excluded_cards?: NonNullable<Json>
          singleton?: boolean
        }
        Relationships: []
      }
      assistant_auto_source_events: {
        Row: {
          area: string
          created_at: string
          event_id: number
          job_id: string | null
          locale: string
          source_key: string
          source_sha: string | null
          withdrawn: boolean
        }
        ComputedFields: never
        Insert: {
          area: string
          created_at?: string
          event_id?: number
          job_id?: string | null
          locale: string
          source_key: string
          source_sha?: string | null
          withdrawn: boolean
        }
        Update: {
          area?: string
          created_at?: string
          event_id?: number
          job_id?: string | null
          locale?: string
          source_key?: string
          source_sha?: string | null
          withdrawn?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "assistant_auto_source_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "assistant_auto_jobs"
            referencedColumns: ["job_id"]
          },
        ]
      }
      build_logs: {
        Row: {
          created_at: string
          id: string
          lesson_id: string | null
          metadata: NonNullable<Json>
          mission_id: string | null
          short_description: string
          title: string
          type: Database["public"]["Enums"]["build_log_type"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          lesson_id?: string | null
          metadata?: NonNullable<Json>
          mission_id?: string | null
          short_description?: string
          title: string
          type: Database["public"]["Enums"]["build_log_type"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          lesson_id?: string | null
          metadata?: NonNullable<Json>
          mission_id?: string | null
          short_description?: string
          title?: string
          type?: Database["public"]["Enums"]["build_log_type"]
          user_id?: string
        }
        Relationships: []
      }
      card_assistant_chunks: {
        Row: {
          area: string
          card_id: string
          chunk_id: string
          content: string
          content_sha256: string
          embedding: string
          embedding_dimensions: number
          embedding_model: string
          locale: string
          payload_sha256: string
          source_sha256: string
          step_id: string
          title: string
          card_assistant_chunk_json: Json | null
        }
        ComputedFields: "card_assistant_chunk_json"
        Insert: {
          area: string
          card_id: string
          chunk_id: string
          content: string
          content_sha256: string
          embedding: string
          embedding_dimensions: number
          embedding_model: string
          locale: string
          payload_sha256: string
          source_sha256: string
          step_id: string
          title: string
        }
        Update: {
          area?: string
          card_id?: string
          chunk_id?: string
          content?: string
          content_sha256?: string
          embedding?: string
          embedding_dimensions?: number
          embedding_model?: string
          locale?: string
          payload_sha256?: string
          source_sha256?: string
          step_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_assistant_chunks_area_card_id_step_id_fkey"
            columns: ["area", "card_id", "step_id"]
            isOneToOne: false
            referencedRelation: "card_assistant_steps"
            referencedColumns: ["area", "card_id", "step_id"]
          },
        ]
      }
      card_assistant_policy: {
        Row: {
          area: string
          card_id: string
          questions_per_hour: number
          runtime_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          area: string
          card_id: string
          questions_per_hour?: number
          runtime_enabled?: boolean
        }
        Update: {
          area?: string
          card_id?: string
          questions_per_hour?: number
          runtime_enabled?: boolean
        }
        Relationships: []
      }
      card_assistant_question_windows: {
        Row: {
          area: string
          card_id: string
          request_ids: string[]
          user_id: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          area: string
          card_id: string
          request_ids?: string[]
          user_id: string
          window_start: string
        }
        Update: {
          area?: string
          card_id?: string
          request_ids?: string[]
          user_id?: string
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_assistant_question_windows_area_card_id_fkey"
            columns: ["area", "card_id"]
            isOneToOne: false
            referencedRelation: "card_assistant_policy"
            referencedColumns: ["area", "card_id"]
          },
        ]
      }
      card_assistant_steps: {
        Row: {
          area: string
          card_id: string
          kids_lesson: number | null
          kids_level: string | null
          preview: boolean
          source_key: string
          station_id: string
          step_id: string
          technical_lesson: string | null
        }
        ComputedFields: never
        Insert: {
          area: string
          card_id: string
          kids_lesson?: number | null
          kids_level?: string | null
          preview: boolean
          source_key: string
          station_id: string
          step_id: string
          technical_lesson?: string | null
        }
        Update: {
          area?: string
          card_id?: string
          kids_lesson?: number | null
          kids_level?: string | null
          preview?: boolean
          source_key?: string
          station_id?: string
          step_id?: string
          technical_lesson?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_assistant_steps_area_card_id_fkey"
            columns: ["area", "card_id"]
            isOneToOne: false
            referencedRelation: "card_assistant_policy"
            referencedColumns: ["area", "card_id"]
          },
        ]
      }
      client_error_logs: {
        Row: {
          created_at: string
          extra: Json | null
          id: string
          message: string
          release: string | null
          scope: string
          stack: string | null
          url: string | null
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          extra?: Json | null
          id?: string
          message: string
          release?: string | null
          scope?: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          extra?: Json | null
          id?: string
          message?: string
          release?: string | null
          scope?: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      contact_acknowledgement_outbox: {
        Row: {
          ack_limited_at: string | null
          ack_reserved_at: string | null
          automation_action: string
          automation_due_at: string | null
          automation_owner_html: string | null
          automation_owner_subject: string | null
          automation_owner_text: string | null
          automation_parent_id: string | null
          automation_processing_consent: boolean | null
          automation_request_kind: string | null
          automation_send_started_at: string | null
          automation_withdrawn_at: string | null
          automation_withdrawn_by: string | null
          blocked: boolean
          claim_token: string | null
          created_at: string
          first_attempt_at: string | null
          html_body: string
          id: string
          intake_claim_token: string | null
          intake_closed_at: string | null
          intake_closed_by: string | null
          intake_lease_until: string | null
          intake_payload_hash: string | null
          intake_recovery_hash: string | null
          intake_reserved_at: string | null
          intake_resolution_ref: string | null
          intake_started_at: string | null
          intake_state: string
          lease_until: string | null
          locale: string
          provider_email_id: string | null
          receipt_at: string | null
          receipt_type: string | null
          recipient: string
          stream: string
          subject: string
          text_body: string
        }
        ComputedFields: never
        Insert: {
          ack_limited_at?: string | null
          ack_reserved_at?: string | null
          automation_action?: string
          automation_due_at?: string | null
          automation_owner_html?: string | null
          automation_owner_subject?: string | null
          automation_owner_text?: string | null
          automation_parent_id?: string | null
          automation_processing_consent?: boolean | null
          automation_request_kind?: string | null
          automation_send_started_at?: string | null
          automation_withdrawn_at?: string | null
          automation_withdrawn_by?: string | null
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          first_attempt_at?: string | null
          html_body: string
          id: string
          intake_claim_token?: string | null
          intake_closed_at?: string | null
          intake_closed_by?: string | null
          intake_lease_until?: string | null
          intake_payload_hash?: string | null
          intake_recovery_hash?: string | null
          intake_reserved_at?: string | null
          intake_resolution_ref?: string | null
          intake_started_at?: string | null
          intake_state?: string
          lease_until?: string | null
          locale: string
          provider_email_id?: string | null
          receipt_at?: string | null
          receipt_type?: string | null
          recipient: string
          stream: string
          subject: string
          text_body: string
        }
        Update: {
          ack_limited_at?: string | null
          ack_reserved_at?: string | null
          automation_action?: string
          automation_due_at?: string | null
          automation_owner_html?: string | null
          automation_owner_subject?: string | null
          automation_owner_text?: string | null
          automation_parent_id?: string | null
          automation_processing_consent?: boolean | null
          automation_request_kind?: string | null
          automation_send_started_at?: string | null
          automation_withdrawn_at?: string | null
          automation_withdrawn_by?: string | null
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          first_attempt_at?: string | null
          html_body?: string
          id?: string
          intake_claim_token?: string | null
          intake_closed_at?: string | null
          intake_closed_by?: string | null
          intake_lease_until?: string | null
          intake_payload_hash?: string | null
          intake_recovery_hash?: string | null
          intake_reserved_at?: string | null
          intake_resolution_ref?: string | null
          intake_started_at?: string | null
          intake_state?: string
          lease_until?: string | null
          locale?: string
          provider_email_id?: string | null
          receipt_at?: string | null
          receipt_type?: string | null
          recipient?: string
          stream?: string
          subject?: string
          text_body?: string
        }
        Relationships: [
          {
            foreignKeyName: "contact_acknowledgement_outbox_automation_parent_id_fkey"
            columns: ["automation_parent_id"]
            isOneToOne: false
            referencedRelation: "contact_acknowledgement_outbox"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_mail_receipts: {
        Row: {
          event_id: string
          event_type: string
          occurred_at: string
          outbox_id: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          event_type: string
          occurred_at: string
          outbox_id: string
          received_at?: string
        }
        Update: {
          event_id?: string
          event_type?: string
          occurred_at?: string
          outbox_id?: string
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "contact_mail_receipts_outbox_id_fkey"
            columns: ["outbox_id"]
            isOneToOne: false
            referencedRelation: "contact_acknowledgement_outbox"
            referencedColumns: ["id"]
          },
        ]
      }
      journey_visits: {
        Row: {
          course_id: string
          lesson_id: string
          line: string
          locale: string
          profile_id: string | null
          subject_id: string
          user_id: string
          visited_at: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          lesson_id: string
          line: string
          locale: string
          profile_id?: string | null
          subject_id: string
          user_id: string
          visited_at?: string
        }
        Update: {
          course_id?: string
          lesson_id?: string
          line?: string
          locale?: string
          profile_id?: string | null
          subject_id?: string
          user_id?: string
          visited_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "journey_visits_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "kids_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      kids_ai_consent_events: {
        Row: {
          action: string
          created_at: string
          id: string
          locale: string
          notice_id: string
          parent_id: string
          profile_id: string
          request_id: string
          sequence: number
          target_event_id: string | null
          text_hash: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          id?: string
          locale: string
          notice_id: string
          parent_id: string
          profile_id: string
          request_id: string
          sequence?: never
          target_event_id?: string | null
          text_hash: string
        }
        Update: {
          action?: string
          created_at?: string
          id?: string
          locale?: string
          notice_id?: string
          parent_id?: string
          profile_id?: string
          request_id?: string
          sequence?: never
          target_event_id?: string | null
          text_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_ai_consent_events_notice_id_fkey"
            columns: ["notice_id"]
            isOneToOne: false
            referencedRelation: "kids_ai_consent_notices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kids_ai_consent_events_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "kids_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kids_ai_consent_events_target_event_id_fkey"
            columns: ["target_event_id"]
            isOneToOne: false
            referencedRelation: "kids_ai_consent_events"
            referencedColumns: ["id"]
          },
        ]
      }
      kids_ai_consent_notices: {
        Row: {
          country_code: string
          enabled: boolean
          id: string
          published_at: string | null
          review_reference: string | null
          text_hashes: NonNullable<Json>
          texts: NonNullable<Json>
          version: string
        }
        ComputedFields: never
        Insert: {
          country_code: string
          enabled?: boolean
          id?: string
          published_at?: string | null
          review_reference?: string | null
          text_hashes?: NonNullable<Json>
          texts: NonNullable<Json>
          version: string
        }
        Update: {
          country_code?: string
          enabled?: boolean
          id?: string
          published_at?: string | null
          review_reference?: string | null
          text_hashes?: NonNullable<Json>
          texts?: NonNullable<Json>
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_ai_consent_notices_country_code_fkey"
            columns: ["country_code"]
            isOneToOne: false
            referencedRelation: "kids_market_release"
            referencedColumns: ["country_code"]
          },
        ]
      }
      kids_consent_policies: {
        Row: {
          consent_text: string
          country_code: string
          enabled: boolean
          id: string
          locale: string
          notice_text: string
          published_at: string
          review_reference: string
          version: string
        }
        ComputedFields: never
        Insert: {
          consent_text: string
          country_code: string
          enabled?: boolean
          id?: string
          locale: string
          notice_text: string
          published_at?: string
          review_reference: string
          version: string
        }
        Update: {
          consent_text?: string
          country_code?: string
          enabled?: boolean
          id?: string
          locale?: string
          notice_text?: string
          published_at?: string
          review_reference?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_consent_policies_country_code_fkey"
            columns: ["country_code"]
            isOneToOne: false
            referencedRelation: "kids_market_release"
            referencedColumns: ["country_code"]
          },
        ]
      }
      kids_content_approvals: {
        Row: {
          approval_reference: string
          approved_at: string
          approved_sha256: string
          lesson_number: number
          level_id: string
          locale: string
        }
        ComputedFields: never
        Insert: {
          approval_reference: string
          approved_at: string
          approved_sha256: string
          lesson_number: number
          level_id: string
          locale: string
        }
        Update: {
          approval_reference?: string
          approved_at?: string
          approved_sha256?: string
          lesson_number?: number
          level_id?: string
          locale?: string
        }
        Relationships: []
      }
      kids_family_entitlements: {
        Row: {
          active_from: string
          active_until: string
          entitlement_reference: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          active_from: string
          active_until: string
          entitlement_reference: string
          parent_id: string
        }
        Update: {
          active_from?: string
          active_until?: string
          entitlement_reference?: string
          parent_id?: string
        }
        Relationships: []
      }
      kids_lesson_progress: {
        Row: {
          lesson_number: number
          level_id: string
          locale: string
          profile_id: string
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          lesson_number: number
          level_id: string
          locale: string
          profile_id: string
          recorded_at?: string
        }
        Update: {
          lesson_number?: number
          level_id?: string
          locale?: string
          profile_id?: string
          recorded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_lesson_progress_profile_id_level_id_fkey"
            columns: ["profile_id", "level_id"]
            isOneToOne: false
            referencedRelation: "kids_profiles"
            referencedColumns: ["id", "level_id"]
          },
        ]
      }
      kids_market_release: {
        Row: {
          accepts_child_data: boolean
          country_code: string
          review_reference: string | null
          reviewed_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepts_child_data?: boolean
          country_code: string
          review_reference?: string | null
          reviewed_at?: string | null
        }
        Update: {
          accepts_child_data?: boolean
          country_code?: string
          review_reference?: string | null
          reviewed_at?: string | null
        }
        Relationships: []
      }
      kids_media: {
        Row: {
          caption_sha256: string
          lesson_number: number
          level_id: string
          locale: string
          staged_at: string
          video_guid: string
          video_sha256: string
        }
        ComputedFields: never
        Insert: {
          caption_sha256: string
          lesson_number: number
          level_id: string
          locale: string
          staged_at?: string
          video_guid: string
          video_sha256: string
        }
        Update: {
          caption_sha256?: string
          lesson_number?: number
          level_id?: string
          locale?: string
          staged_at?: string
          video_guid?: string
          video_sha256?: string
        }
        Relationships: []
      }
      kids_parent_access_requests: {
        Row: {
          adult_confirmed: boolean
          country_code: string | null
          parent_email: string
          parent_id: string
          request_notice_version: string
          requested_at: string
          review_reference: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          adult_confirmed?: boolean
          country_code?: string | null
          parent_email: string
          parent_id: string
          request_notice_version?: string
          requested_at?: string
          review_reference?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          adult_confirmed?: boolean
          country_code?: string | null
          parent_email?: string
          parent_id?: string
          request_notice_version?: string
          requested_at?: string
          review_reference?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_parent_access_requests_country_code_fkey"
            columns: ["country_code"]
            isOneToOne: false
            referencedRelation: "kids_market_release"
            referencedColumns: ["country_code"]
          },
        ]
      }
      kids_parent_attestations: {
        Row: {
          attested_at: string
          country_code: string
          parent_id: string
          policy_id: string
        }
        ComputedFields: never
        Insert: {
          attested_at?: string
          country_code: string
          parent_id: string
          policy_id: string
        }
        Update: {
          attested_at?: string
          country_code?: string
          parent_id?: string
          policy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_parent_attestations_country_code_fkey"
            columns: ["country_code"]
            isOneToOne: false
            referencedRelation: "kids_market_release"
            referencedColumns: ["country_code"]
          },
          {
            foreignKeyName: "kids_parent_attestations_policy_id_fkey"
            columns: ["policy_id"]
            isOneToOne: false
            referencedRelation: "kids_consent_policies"
            referencedColumns: ["id"]
          },
        ]
      }
      kids_parent_verifications: {
        Row: {
          parent_id: string
          verification_reference: string
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          parent_id: string
          verification_reference: string
          verified_at: string
        }
        Update: {
          parent_id?: string
          verification_reference?: string
          verified_at?: string
        }
        Relationships: []
      }
      kids_profile_consents: {
        Row: {
          accepted_at: string
          guardian_reference: string
          parent_id: string
          policy_id: string
          profile_id: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          guardian_reference: string
          parent_id: string
          policy_id: string
          profile_id: string
          withdrawn_at?: string | null
        }
        Update: {
          accepted_at?: string
          guardian_reference?: string
          parent_id?: string
          policy_id?: string
          profile_id?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kids_profile_consents_policy_id_fkey"
            columns: ["policy_id"]
            isOneToOne: false
            referencedRelation: "kids_consent_policies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kids_profile_consents_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "kids_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      kids_profiles: {
        Row: {
          created_at: string
          display_name: string
          id: string
          level_id: string
          parent_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name: string
          id?: string
          level_id: string
          parent_id: string
        }
        Update: {
          created_at?: string
          display_name?: string
          id?: string
          level_id?: string
          parent_id?: string
        }
        Relationships: []
      }
      kids_release_control: {
        Row: {
          accepts_child_data: boolean
          lesson_access_enabled: boolean
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          accepts_child_data?: boolean
          lesson_access_enabled?: boolean
          singleton?: boolean
        }
        Update: {
          accepts_child_data?: boolean
          lesson_access_enabled?: boolean
          singleton?: boolean
        }
        Relationships: []
      }
      kids_retention_control: {
        Row: {
          deletion_enabled: boolean
          notices_enabled: boolean
          release_reference: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          deletion_enabled?: boolean
          notices_enabled?: boolean
          release_reference?: string | null
          singleton?: boolean
        }
        Update: {
          deletion_enabled?: boolean
          notices_enabled?: boolean
          release_reference?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      kids_retention_delivery_events: {
        Row: {
          event_id: string
          event_type: string
          notice_id: string
          occurred_at: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          event_type: string
          notice_id: string
          occurred_at: string
          received_at?: string
        }
        Update: {
          event_id?: string
          event_type?: string
          notice_id?: string
          occurred_at?: string
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_retention_delivery_events_notice_id_fkey"
            columns: ["notice_id"]
            isOneToOne: false
            referencedRelation: "kids_retention_notices"
            referencedColumns: ["id"]
          },
        ]
      }
      kids_retention_notices: {
        Row: {
          claim_token: string | null
          created_at: string
          deleted_at: string | null
          deleted_profile_count: number | null
          delivered_at: string | null
          expiry: string
          failure_at: string | null
          first_attempt_at: string | null
          id: string
          lease_until: string | null
          parent_id: string
          profile_ids: string[]
          provider_email_id: string | null
          recipient_email: string | null
          state: string
        }
        ComputedFields: never
        Insert: {
          claim_token?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_profile_count?: number | null
          delivered_at?: string | null
          expiry: string
          failure_at?: string | null
          first_attempt_at?: string | null
          id?: string
          lease_until?: string | null
          parent_id: string
          profile_ids: string[]
          provider_email_id?: string | null
          recipient_email?: string | null
          state?: string
        }
        Update: {
          claim_token?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_profile_count?: number | null
          delivered_at?: string | null
          expiry?: string
          failure_at?: string | null
          first_attempt_at?: string | null
          id?: string
          lease_until?: string | null
          parent_id?: string
          profile_ids?: string[]
          provider_email_id?: string | null
          recipient_email?: string | null
          state?: string
        }
        Relationships: []
      }
      kids_stripe_events: {
        Row: {
          event_id: string
          parent_id: string
          received_at: string
          stripe_environment: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          parent_id: string
          received_at?: string
          stripe_environment?: string
        }
        Update: {
          event_id?: string
          parent_id?: string
          received_at?: string
          stripe_environment?: string
        }
        Relationships: []
      }
      kids_stripe_prices: {
        Row: {
          amount_minor: number
          billing_interval: string
          currency_code: string
          discounted: boolean
          gateway_price_id: string
          gateway_product_id: string
          market_code: string
          stripe_environment: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          billing_interval: string
          currency_code: string
          discounted: boolean
          gateway_price_id: string
          gateway_product_id: string
          market_code: string
          stripe_environment?: string
        }
        Update: {
          amount_minor?: number
          billing_interval?: string
          currency_code?: string
          discounted?: boolean
          gateway_price_id?: string
          gateway_product_id?: string
          market_code?: string
          stripe_environment?: string
        }
        Relationships: []
      }
      kids_stripe_refunds: {
        Row: {
          amount_minor: number
          invoice_id: string
          parent_id: string
          refund_id: string
          status: string
          stripe_environment: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          invoice_id: string
          parent_id: string
          refund_id: string
          status: string
          stripe_environment?: string
        }
        Update: {
          amount_minor?: number
          invoice_id?: string
          parent_id?: string
          refund_id?: string
          status?: string
          stripe_environment?: string
        }
        Relationships: []
      }
      kids_stripe_subscriptions: {
        Row: {
          gateway_customer_id: string
          gateway_price_id: string
          gateway_subscription_id: string
          last_event_at: string
          latest_paid_invoice_id: string | null
          paid_through: string | null
          parent_id: string
          status: string
          stripe_environment: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          gateway_customer_id: string
          gateway_price_id: string
          gateway_subscription_id: string
          last_event_at: string
          latest_paid_invoice_id?: string | null
          paid_through?: string | null
          parent_id: string
          status: string
          stripe_environment?: string
          updated_at?: string
        }
        Update: {
          gateway_customer_id?: string
          gateway_price_id?: string
          gateway_subscription_id?: string
          last_event_at?: string
          latest_paid_invoice_id?: string | null
          paid_through?: string | null
          parent_id?: string
          status?: string
          stripe_environment?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_stripe_subscriptions_gateway_price_id_fkey"
            columns: ["gateway_price_id"]
            isOneToOne: false
            referencedRelation: "kids_stripe_prices"
            referencedColumns: ["gateway_price_id"]
          },
        ]
      }
      knowledge_chunks: {
        Row: {
          chunk_checksum: string | null
          chunk_position: number | null
          content: string
          content_type: string | null
          content_version: string | null
          created_at: string
          embedding: string | null
          id: string
          index_state: string | null
          index_version: string | null
          indexing_failed: boolean
          lesson_id: string | null
          locale: string | null
          metadata: NonNullable<Json>
          module_id: string | null
          package_checksum: string | null
          package_path: string | null
          path_id: string | null
          production_route: string | null
          section_index: number | null
          section_role: string | null
          source_id: string
          source_sha: string | null
          source_type: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          chunk_checksum?: string | null
          chunk_position?: number | null
          content: string
          content_type?: string | null
          content_version?: string | null
          created_at?: string
          embedding?: string | null
          id?: string
          index_state?: string | null
          index_version?: string | null
          indexing_failed?: boolean
          lesson_id?: string | null
          locale?: string | null
          metadata?: NonNullable<Json>
          module_id?: string | null
          package_checksum?: string | null
          package_path?: string | null
          path_id?: string | null
          production_route?: string | null
          section_index?: number | null
          section_role?: string | null
          source_id: string
          source_sha?: string | null
          source_type: string
          title: string
          updated_at?: string
        }
        Update: {
          chunk_checksum?: string | null
          chunk_position?: number | null
          content?: string
          content_type?: string | null
          content_version?: string | null
          created_at?: string
          embedding?: string | null
          id?: string
          index_state?: string | null
          index_version?: string | null
          indexing_failed?: boolean
          lesson_id?: string | null
          locale?: string | null
          metadata?: NonNullable<Json>
          module_id?: string | null
          package_checksum?: string | null
          package_path?: string | null
          path_id?: string | null
          production_route?: string | null
          section_index?: number | null
          section_role?: string | null
          source_id?: string
          source_sha?: string | null
          source_type?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      learner_events: {
        Row: {
          created_at: string
          event_type: string
          id: string
          lesson_id: string | null
          metadata: NonNullable<Json>
          mission_id: string | null
          module_id: string | null
          path_id: string | null
          session_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          lesson_id?: string | null
          metadata?: NonNullable<Json>
          mission_id?: string | null
          module_id?: string | null
          path_id?: string | null
          session_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          lesson_id?: string | null
          metadata?: NonNullable<Json>
          mission_id?: string | null
          module_id?: string | null
          path_id?: string | null
          session_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      learner_triage: {
        Row: {
          created_at: string
          entry_lesson_id: string
          goal: Database["public"]["Enums"]["learner_goal"]
          level: Database["public"]["Enums"]["learner_level"]
          time_avail: Database["public"]["Enums"]["learner_time"]
          track: Database["public"]["Enums"]["learner_track"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          entry_lesson_id: string
          goal: Database["public"]["Enums"]["learner_goal"]
          level: Database["public"]["Enums"]["learner_level"]
          time_avail: Database["public"]["Enums"]["learner_time"]
          track: Database["public"]["Enums"]["learner_track"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          entry_lesson_id?: string
          goal?: Database["public"]["Enums"]["learner_goal"]
          level?: Database["public"]["Enums"]["learner_level"]
          time_avail?: Database["public"]["Enums"]["learner_time"]
          track?: Database["public"]["Enums"]["learner_track"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      lesson_feedback: {
        Row: {
          boring: boolean | null
          comment: string | null
          confusing: boolean | null
          created_at: string
          id: string
          lesson_id: string
          momentum_score: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          boring?: boolean | null
          comment?: string | null
          confusing?: boolean | null
          created_at?: string
          id?: string
          lesson_id: string
          momentum_score?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          boring?: boolean | null
          comment?: string | null
          confusing?: boolean | null
          created_at?: string
          id?: string
          lesson_id?: string
          momentum_score?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      lesson_notes: {
        Row: {
          content: string
          created_at: string
          id: string
          lesson_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content?: string
          created_at?: string
          id?: string
          lesson_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          lesson_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      lesson_progress: {
        Row: {
          created_at: string
          id: string
          lesson_id: string
          status: Database["public"]["Enums"]["lesson_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          lesson_id: string
          status?: Database["public"]["Enums"]["lesson_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          lesson_id?: string
          status?: Database["public"]["Enums"]["lesson_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      lesson_quiz_attempts: {
        Row: {
          attempted_at: string
          bloom_level: string | null
          content_version: string | null
          id: string
          is_correct: boolean
          lesson_id: string
          locale: string | null
          question_id: string
          selected_index: number
          source_snapshot: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string
          bloom_level?: string | null
          content_version?: string | null
          id?: string
          is_correct: boolean
          lesson_id: string
          locale?: string | null
          question_id: string
          selected_index: number
          source_snapshot?: Json | null
          user_id: string
        }
        Update: {
          attempted_at?: string
          bloom_level?: string | null
          content_version?: string | null
          id?: string
          is_correct?: boolean
          lesson_id?: string
          locale?: string | null
          question_id?: string
          selected_index?: number
          source_snapshot?: Json | null
          user_id?: string
        }
        Relationships: []
      }
      lesson_review_schedule: {
        Row: {
          created_at: string
          ease: number
          interval_days: number
          lapses: number
          last_reviewed_at: string | null
          lesson_id: string
          next_review_at: string
          reviews: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ease?: number
          interval_days?: number
          lapses?: number
          last_reviewed_at?: string | null
          lesson_id: string
          next_review_at?: string
          reviews?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          ease?: number
          interval_days?: number
          lapses?: number
          last_reviewed_at?: string | null
          lesson_id?: string
          next_review_at?: string
          reviews?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      mission_submissions: {
        Row: {
          attempt_count: number
          created_at: string
          evaluated_at: string | null
          feedback: string | null
          id: string
          lesson_id: string | null
          mission_id: string
          score: number | null
          status: Database["public"]["Enums"]["mission_submission_status"]
          submission_metadata: NonNullable<Json>
          submission_text: string | null
          submission_url: string | null
          submitted_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          created_at?: string
          evaluated_at?: string | null
          feedback?: string | null
          id?: string
          lesson_id?: string | null
          mission_id: string
          score?: number | null
          status?: Database["public"]["Enums"]["mission_submission_status"]
          submission_metadata?: NonNullable<Json>
          submission_text?: string | null
          submission_url?: string | null
          submitted_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attempt_count?: number
          created_at?: string
          evaluated_at?: string | null
          feedback?: string | null
          id?: string
          lesson_id?: string | null
          mission_id?: string
          score?: number | null
          status?: Database["public"]["Enums"]["mission_submission_status"]
          submission_metadata?: NonNullable<Json>
          submission_text?: string | null
          submission_url?: string | null
          submitted_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      rag_current_batches: {
        Row: {
          chunk_ids: NonNullable<Json>
          lease_token: string | null
          lease_until: string | null
          ordinal: number
          provider_reserved: boolean
          release_id: string
          request_id: string | null
          state: string
        }
        ComputedFields: never
        Insert: {
          chunk_ids: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          ordinal: number
          provider_reserved?: boolean
          release_id: string
          request_id?: string | null
          state?: string
        }
        Update: {
          chunk_ids?: NonNullable<Json>
          lease_token?: string | null
          lease_until?: string | null
          ordinal?: number
          provider_reserved?: boolean
          release_id?: string
          request_id?: string | null
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "rag_current_batches_release_id_fkey"
            columns: ["release_id"]
            isOneToOne: false
            referencedRelation: "rag_current_releases"
            referencedColumns: ["release_id"]
          },
        ]
      }
      rag_current_releases: {
        Row: {
          approval: NonNullable<Json>
          created_at: string
          execution_id: string
          material: string
          previous_version: string | null
          provider_attempts: number
          release_id: string
        }
        ComputedFields: never
        Insert: {
          approval: NonNullable<Json>
          created_at?: string
          execution_id?: string
          material: string
          previous_version?: string | null
          provider_attempts?: number
          release_id: string
        }
        Update: {
          approval?: NonNullable<Json>
          created_at?: string
          execution_id?: string
          material?: string
          previous_version?: string | null
          provider_attempts?: number
          release_id?: string
        }
        Relationships: []
      }
      rag_current_requests: {
        Row: {
          operation: string
          release_id: string
          request_id: string
          result: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          operation: string
          release_id: string
          request_id: string
          result: NonNullable<Json>
        }
        Update: {
          operation?: string
          release_id?: string
          request_id?: string
          result?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "rag_current_requests_release_id_fkey"
            columns: ["release_id"]
            isOneToOne: false
            referencedRelation: "rag_current_releases"
            referencedColumns: ["release_id"]
          },
        ]
      }
      rag_current_retirements: {
        Row: {
          batch_ordinal: number
          chunk_ids: NonNullable<Json>
          coverage_sha256: string
          execution_id: string
          legacy_audit_md5: string
          legacy_audit_sha256: string
          provider_outcome: string
          reason: string
          release_id: string
          retired_at: string
          successor_execution_id: string
          successor_release_id: string
          successor_version: string
          unknown_request_id: string
        }
        ComputedFields: never
        Insert: {
          batch_ordinal: number
          chunk_ids: NonNullable<Json>
          coverage_sha256: string
          execution_id: string
          legacy_audit_md5: string
          legacy_audit_sha256: string
          provider_outcome?: string
          reason?: string
          release_id: string
          retired_at?: string
          successor_execution_id: string
          successor_release_id: string
          successor_version: string
          unknown_request_id: string
        }
        Update: {
          batch_ordinal?: number
          chunk_ids?: NonNullable<Json>
          coverage_sha256?: string
          execution_id?: string
          legacy_audit_md5?: string
          legacy_audit_sha256?: string
          provider_outcome?: string
          reason?: string
          release_id?: string
          retired_at?: string
          successor_execution_id?: string
          successor_release_id?: string
          successor_version?: string
          unknown_request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rag_current_retirements_release_id_fkey"
            columns: ["release_id"]
            isOneToOne: true
            referencedRelation: "rag_current_releases"
            referencedColumns: ["release_id"]
          },
          {
            foreignKeyName: "rag_current_retirements_successor_release_id_fkey"
            columns: ["successor_release_id"]
            isOneToOne: false
            referencedRelation: "rag_current_releases"
            referencedColumns: ["release_id"]
          },
        ]
      }
      rag_import_batches: {
        Row: {
          accepted_row_count: number
          attempt_count: number
          batch_ordinal: number
          chunk_count: number
          chunk_offset: number
          created_at: string
          id: string
          last_error_code: string | null
          lease_expires_at: string | null
          lease_token: string | null
          session_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accepted_row_count?: number
          attempt_count?: number
          batch_ordinal: number
          chunk_count: number
          chunk_offset: number
          created_at?: string
          id?: string
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          session_id: string
          status: string
          updated_at?: string
        }
        Update: {
          accepted_row_count?: number
          attempt_count?: number
          batch_ordinal?: number
          chunk_count?: number
          chunk_offset?: number
          created_at?: string
          id?: string
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          session_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rag_import_batches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "rag_import_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      rag_import_sessions: {
        Row: {
          accepted_chunk_count: number
          authoritative_lookup_sha256: string
          chunk_manifest_sha256: string
          chunks_sha256: string
          created_at: string
          embedding_dimensions: number
          embedding_model: string
          execution_id: string
          expected_chunk_count: number
          expected_package_count: number
          id: string
          index_version: string
          last_error_code: string | null
          package_manifest_sha256: string
          planned_batch_count: number
          provider_attempt_total: number
          source_sha: string
          status: string
          updated_at: string
          version_key: string
        }
        ComputedFields: never
        Insert: {
          accepted_chunk_count?: number
          authoritative_lookup_sha256: string
          chunk_manifest_sha256: string
          chunks_sha256: string
          created_at?: string
          embedding_dimensions: number
          embedding_model: string
          execution_id: string
          expected_chunk_count: number
          expected_package_count: number
          id?: string
          index_version: string
          last_error_code?: string | null
          package_manifest_sha256: string
          planned_batch_count?: number
          provider_attempt_total?: number
          source_sha: string
          status: string
          updated_at?: string
          version_key: string
        }
        Update: {
          accepted_chunk_count?: number
          authoritative_lookup_sha256?: string
          chunk_manifest_sha256?: string
          chunks_sha256?: string
          created_at?: string
          embedding_dimensions?: number
          embedding_model?: string
          execution_id?: string
          expected_chunk_count?: number
          expected_package_count?: number
          id?: string
          index_version?: string
          last_error_code?: string | null
          package_manifest_sha256?: string
          planned_batch_count?: number
          provider_attempt_total?: number
          source_sha?: string
          status?: string
          updated_at?: string
          version_key?: string
        }
        Relationships: []
      }
      rag_index_versions: {
        Row: {
          activated_at: string | null
          chunk_count: number
          chunk_manifest_checksum: string
          created_at: string
          embedding_model: string
          failure_reason: string | null
          id: string
          package_count: number
          source_sha: string
          status: string
          superseded_at: string | null
          version_key: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          chunk_count?: number
          chunk_manifest_checksum: string
          created_at?: string
          embedding_model?: string
          failure_reason?: string | null
          id?: string
          package_count?: number
          source_sha: string
          status: string
          superseded_at?: string | null
          version_key: string
        }
        Update: {
          activated_at?: string | null
          chunk_count?: number
          chunk_manifest_checksum?: string
          created_at?: string
          embedding_model?: string
          failure_reason?: string | null
          id?: string
          package_count?: number
          source_sha?: string
          status?: string
          superseded_at?: string | null
          version_key?: string
        }
        Relationships: []
      }
      rate_limit_buckets: {
        Row: {
          bucket_key: string
          count: number
          updated_at: string
          user_id: string
          window_started_at: string
        }
        ComputedFields: never
        Insert: {
          bucket_key: string
          count?: number
          updated_at?: string
          user_id: string
          window_started_at?: string
        }
        Update: {
          bucket_key?: string
          count?: number
          updated_at?: string
          user_id?: string
          window_started_at?: string
        }
        Relationships: []
      }
      roadmap_items: {
        Row: {
          completed_at: string | null
          created_at: string
          description: string | null
          id: string
          notes: string | null
          phase: Database["public"]["Enums"]["roadmap_phase"]
          sort_order: number
          status: Database["public"]["Enums"]["roadmap_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          description?: string | null
          id?: string
          notes?: string | null
          phase?: Database["public"]["Enums"]["roadmap_phase"]
          sort_order?: number
          status?: Database["public"]["Enums"]["roadmap_status"]
          title: string
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          description?: string | null
          id?: string
          notes?: string | null
          phase?: Database["public"]["Enums"]["roadmap_phase"]
          sort_order?: number
          status?: Database["public"]["Enums"]["roadmap_status"]
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      shadow_watchlist: {
        Row: {
          enabled: boolean
          notes: string | null
          started_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          notes?: string | null
          started_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          enabled?: boolean
          notes?: string | null
          started_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      stripe_live_offer_admin_audit: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          id: string
          parameters: NonNullable<Json>
          request_key: string
          target_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          id?: string
          parameters: NonNullable<Json>
          request_key: string
          target_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          id?: string
          parameters?: NonNullable<Json>
          request_key?: string
          target_id?: string
        }
        Relationships: []
      }
      stripe_live_offer_mappings: {
        Row: {
          billing_interval: string
          coupon_id: string
          created_at: string
          currency: string
          duration: string
          duration_in_months: number | null
          enabled: boolean
          id: string
          kind: string
          market_code: string
          offer_id: string
          package: string
          price_id: string
          product_id: string
          promotion_code_id: string
          reviewed_at: string | null
          value_minor: number
          version: number
        }
        ComputedFields: never
        Insert: {
          billing_interval: string
          coupon_id: string
          created_at?: string
          currency: string
          duration: string
          duration_in_months?: number | null
          enabled?: boolean
          id?: string
          kind: string
          market_code: string
          offer_id: string
          package: string
          price_id: string
          product_id: string
          promotion_code_id: string
          reviewed_at?: string | null
          value_minor: number
          version: number
        }
        Update: {
          billing_interval?: string
          coupon_id?: string
          created_at?: string
          currency?: string
          duration?: string
          duration_in_months?: number | null
          enabled?: boolean
          id?: string
          kind?: string
          market_code?: string
          offer_id?: string
          package?: string
          price_id?: string
          product_id?: string
          promotion_code_id?: string
          reviewed_at?: string | null
          value_minor?: number
          version?: number
        }
        Relationships: []
      }
      stripe_live_offer_reservations: {
        Row: {
          consumed_at: string | null
          consumed_invoice_id: string | null
          created_at: string
          customer_id: string | null
          expires_at: string
          final_minor: number
          id: string
          mapping_id: string
          offer_id: string
          original_minor: number
          phone: string | null
          recipient_email: string
          renewal: boolean
          request_key: string
          session_id: string | null
          subscription_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          consumed_at?: string | null
          consumed_invoice_id?: string | null
          created_at?: string
          customer_id?: string | null
          expires_at: string
          final_minor: number
          id?: string
          mapping_id: string
          offer_id: string
          original_minor: number
          phone?: string | null
          recipient_email: string
          renewal?: boolean
          request_key: string
          session_id?: string | null
          subscription_id?: string | null
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          consumed_invoice_id?: string | null
          created_at?: string
          customer_id?: string | null
          expires_at?: string
          final_minor?: number
          id?: string
          mapping_id?: string
          offer_id?: string
          original_minor?: number
          phone?: string | null
          recipient_email?: string
          renewal?: boolean
          request_key?: string
          session_id?: string | null
          subscription_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_live_offer_reservations_mapping_id_fkey"
            columns: ["mapping_id"]
            isOneToOne: false
            referencedRelation: "stripe_live_offer_mappings"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_mail_outbox: {
        Row: {
          blocked: boolean
          claim_token: string | null
          created_at: string
          display_name: string | null
          event_id: string
          first_attempt_at: string | null
          kind: string
          lease_until: string | null
          plan_key: string
          preferred_locale: string | null
          provider_email_id: string | null
          recipient: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          event_id: string
          first_attempt_at?: string | null
          kind: string
          lease_until?: string | null
          plan_key: string
          preferred_locale?: string | null
          provider_email_id?: string | null
          recipient: string
          user_id: string
        }
        Update: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          event_id?: string
          first_attempt_at?: string | null
          kind?: string
          lease_until?: string | null
          plan_key?: string
          preferred_locale?: string | null
          provider_email_id?: string | null
          recipient?: string
          user_id?: string
        }
        Relationships: []
      }
      technical_asset_manifest: {
        Row: {
          kind: string
          lesson_id: string
          locale: string
          path: string
          sha256: string
        }
        ComputedFields: never
        Insert: {
          kind: string
          lesson_id: string
          locale: string
          path: string
          sha256: string
        }
        Update: {
          kind?: string
          lesson_id?: string
          locale?: string
          path?: string
          sha256?: string
        }
        Relationships: []
      }
      technical_lesson_content: {
        Row: {
          kind: string
          lesson_id: string
          locale: string
          payload: NonNullable<Json>
          source_sha256: string
          video_guid: string
        }
        ComputedFields: never
        Insert: {
          kind: string
          lesson_id: string
          locale: string
          payload: NonNullable<Json>
          source_sha256: string
          video_guid: string
        }
        Update: {
          kind?: string
          lesson_id?: string
          locale?: string
          payload?: NonNullable<Json>
          source_sha256?: string
          video_guid?: string
        }
        Relationships: []
      }
      technical_mail_outbox: {
        Row: {
          blocked: boolean
          claim_token: string | null
          created_at: string
          display_name: string | null
          first_attempt_at: string | null
          id: string
          invoice_id: string
          kind: string
          lease_until: string | null
          locale: string | null
          provider_email_id: string | null
          recipient: string
          subscription_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          first_attempt_at?: string | null
          id?: string
          invoice_id: string
          kind: string
          lease_until?: string | null
          locale?: string | null
          provider_email_id?: string | null
          recipient: string
          subscription_id: string
          user_id: string
        }
        Update: {
          blocked?: boolean
          claim_token?: string | null
          created_at?: string
          display_name?: string | null
          first_attempt_at?: string | null
          id?: string
          invoice_id?: string
          kind?: string
          lease_until?: string | null
          locale?: string | null
          provider_email_id?: string | null
          recipient?: string
          subscription_id?: string
          user_id?: string
        }
        Relationships: []
      }
      technical_progress: {
        Row: {
          drafts: NonNullable<Json>
          lesson_id: string
          practice_reviewed: boolean
          quiz_passed: boolean
          quiz_revision: number
          read: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          drafts?: NonNullable<Json>
          lesson_id: string
          practice_reviewed?: boolean
          quiz_passed?: boolean
          quiz_revision?: number
          read?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          drafts?: NonNullable<Json>
          lesson_id?: string
          practice_reviewed?: boolean
          quiz_passed?: boolean
          quiz_revision?: number
          read?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      technical_release_control: {
        Row: {
          enabled: boolean
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          singleton?: boolean
        }
        Update: {
          enabled?: boolean
          singleton?: boolean
        }
        Relationships: []
      }
      technical_video_replacement_batches: {
        Row: {
          baseline: NonNullable<Json>
          batch_id: string
          enabled: boolean
          expires_at: string
          source_sha: string
        }
        ComputedFields: never
        Insert: {
          baseline: NonNullable<Json>
          batch_id: string
          enabled?: boolean
          expires_at: string
          source_sha: string
        }
        Update: {
          baseline?: NonNullable<Json>
          batch_id?: string
          enabled?: boolean
          expires_at?: string
          source_sha?: string
        }
        Relationships: []
      }
      technical_video_replacement_receipts: {
        Row: {
          audio_sha256: string
          backup_artifact_id: string
          backup_sha256: string
          batch_id: string
          duration_seconds: number
          lesson_id: string
          linked_at: string | null
          locale: string
          new_guid: string
          old_guid: string
          run_id: string
          source_sha256: string
          status: string
          video_sha256: string
        }
        ComputedFields: never
        Insert: {
          audio_sha256: string
          backup_artifact_id: string
          backup_sha256: string
          batch_id: string
          duration_seconds: number
          lesson_id: string
          linked_at?: string | null
          locale: string
          new_guid: string
          old_guid: string
          run_id: string
          source_sha256: string
          status: string
          video_sha256: string
        }
        Update: {
          audio_sha256?: string
          backup_artifact_id?: string
          backup_sha256?: string
          batch_id?: string
          duration_seconds?: number
          lesson_id?: string
          linked_at?: string | null
          locale?: string
          new_guid?: string
          old_guid?: string
          run_id?: string
          source_sha256?: string
          status?: string
          video_sha256?: string
        }
        Relationships: [
          {
            foreignKeyName: "technical_video_replacement_receipts_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "technical_video_replacement_batches"
            referencedColumns: ["batch_id"]
          },
        ]
      }
      user_active_device: {
        Row: {
          device_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          device_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          device_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_activity_time: {
        Row: {
          created_at: string
          id: string
          total_seconds: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          total_seconds?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          total_seconds?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_lesson_status: {
        Row: {
          created_at: string
          id: string
          lesson_id: string
          status: Database["public"]["Enums"]["lesson_status_v2"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          lesson_id: string
          status?: Database["public"]["Enums"]["lesson_status_v2"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          lesson_id?: string
          status?: Database["public"]["Enums"]["lesson_status_v2"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_mission_state: {
        Row: {
          created_at: string
          id: string
          mission_id: string
          state: Database["public"]["Enums"]["mission_state"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          mission_id: string
          state?: Database["public"]["Enums"]["mission_state"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          mission_id?: string
          state?: Database["public"]["Enums"]["mission_state"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_shadow_events: {
        Row: {
          created_at: string
          duration_ms: number | null
          element_selector: string | null
          element_text: string | null
          event_type: string
          id: string
          metadata: NonNullable<Json>
          path: string | null
          scroll_depth: number | null
          session_id: string
          user_id: string
          viewport_h: number | null
          viewport_w: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          duration_ms?: number | null
          element_selector?: string | null
          element_text?: string | null
          event_type: string
          id?: string
          metadata?: NonNullable<Json>
          path?: string | null
          scroll_depth?: number | null
          session_id: string
          user_id: string
          viewport_h?: number | null
          viewport_w?: number | null
        }
        Update: {
          created_at?: string
          duration_ms?: number | null
          element_selector?: string | null
          element_text?: string | null
          event_type?: string
          id?: string
          metadata?: NonNullable<Json>
          path?: string | null
          scroll_depth?: number | null
          session_id?: string
          user_id?: string
          viewport_h?: number | null
          viewport_w?: number | null
        }
        Relationships: []
      }
      user_streaks: {
        Row: {
          created_at: string
          current_streak: number
          last_activity_date: string | null
          longest_streak: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_streak?: number
          last_activity_date?: string | null
          longest_streak?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_streak?: number
          last_activity_date?: string | null
          longest_streak?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_subscriptions: {
        Row: {
          created_at: string
          current_period_end: string | null
          provider: string | null
          provider_customer_id: string | null
          provider_subscription_id: string | null
          status: string | null
          tier: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_period_end?: string | null
          provider?: string | null
          provider_customer_id?: string | null
          provider_subscription_id?: string | null
          status?: string | null
          tier?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_period_end?: string | null
          provider?: string | null
          provider_customer_id?: string | null
          provider_subscription_id?: string | null
          status?: string | null
          tier?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_validation_sessions: {
        Row: {
          created_at: string
          first_3_lessons_completed: boolean
          id: string
          notes: string | null
          reached_wow_within_7min: boolean | null
          started_at: string
          updated_at: string
          user_id: string | null
          user_label: string | null
          wow_moment_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          first_3_lessons_completed?: boolean
          id?: string
          notes?: string | null
          reached_wow_within_7min?: boolean | null
          started_at?: string
          updated_at?: string
          user_id?: string | null
          user_label?: string | null
          wow_moment_at?: string | null
        }
        Update: {
          created_at?: string
          first_3_lessons_completed?: boolean
          id?: string
          notes?: string | null
          reached_wow_within_7min?: boolean | null
          started_at?: string
          updated_at?: string
          user_id?: string | null
          user_label?: string | null
          wow_moment_at?: string | null
        }
        Relationships: []
      }
      v9_apply_decisions: {
        Row: {
          decided_at: string
          decided_by: string | null
          decision: string
          lesson_id: string
          new_order: Json | null
          notes: string | null
        }
        ComputedFields: never
        Insert: {
          decided_at?: string
          decided_by?: string | null
          decision: string
          lesson_id: string
          new_order?: Json | null
          notes?: string | null
        }
        Update: {
          decided_at?: string
          decided_by?: string | null
          decision?: string
          lesson_id?: string
          new_order?: Json | null
          notes?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      assistant_auto_intake_status: {
        Row: {
          area: string | null
          created_at: string | null
          error_code: string | null
          event_id: number | null
          job_id: string | null
          locale: string | null
          next_offset: number | null
          scope_count: number | null
          source_key: string | null
          source_sha: string | null
          state: string | null
          withdrawn: boolean | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "assistant_auto_source_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "assistant_auto_jobs"
            referencedColumns: ["job_id"]
          },
        ]
      }
    }
    Functions: {
      academic_assistant_access: {
        Args: { p_course: string; p_lesson: string; p_locale: string }
        Returns: string
      }
      academic_assistant_allowed: {
        Args: { p_course: string; p_lesson: string; p_locale: string }
        Returns: boolean
      }
      academic_assistant_previous_advance: {
        Args: { p_lease_token: string; p_next_stage: string; p_user_id: string }
        Returns: Json
      }
      academic_assistant_take_question: {
        Args: {
          p_course: string
          p_lesson: string
          p_locale: string
          p_request: string
        }
        Returns: Json
      }
      academic_can_access: {
        Args: { p_course: string; p_lesson: string; p_locale: string }
        Returns: boolean
      }
      academic_catalogue: { Args: { p_locale: string }; Returns: Json }
      academic_command: {
        Args: {
          p_action: string
          p_course?: string
          p_data?: Json
          p_lesson?: string
          p_locale?: string
        }
        Returns: Json
      }
      academic_mail_command: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      academic_rag_match: {
        Args: {
          p_course: string
          p_embedding: string
          p_limit?: number
          p_locale: string
        }
        Returns: {
          content: string
          course_id: string
          lesson_id: string
          locale: string
          section_id: string
          similarity: number
        }[]
      }
      academic_review_allowed: { Args: { p_course: string }; Returns: boolean }
      academic_storage_allowed: { Args: { p_path: string }; Returns: boolean }
      academic_sync_chunks: {
        Args: { p_course: string; p_rows: Json; p_scopes: Json }
        Returns: number
      }
      accept_commercial_invitation: {
        Args: { p_grant_id: string }
        Returns: Json
      }
      access_notice_control: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      access_notice_mail: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      account_phone_command: {
        Args: { p_action: string; p_actor: string; p_data?: Json }
        Returns: Json
      }
      activate_campaign_stripe_renewal: {
        Args: { p_id: string; p_schedule: string }
        Returns: boolean
      }
      activate_my_email_access_grants: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      activate_rag_index_version: {
        Args: { p_version_key: string }
        Returns: Json
      }
      admin_account_phone_command: {
        Args: { p_action: string; p_actor: string; p_data?: Json }
        Returns: Json
      }
      admin_account_summary: { Args: { p_email: string }; Returns: Json }
      admin_contact_automation_command: {
        Args: {
          p_action: string
          p_actor: string
          p_id: string
          p_owner: string
          p_reference?: string
        }
        Returns: Json
      }
      apply_academic_stripe_event: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_occurred_at: string
          p_paid: boolean
          p_paid_invoice_id: string
          p_parent_id: string
          p_period_end: string
          p_period_start: string
          p_price_id: string
          p_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      apply_academic_stripe_refund: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_invoice_amount: number
          p_invoice_id: string
          p_occurred_at: string
          p_parent_id: string
          p_refund_amount: number
          p_refund_id: string
          p_refund_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      apply_commercial_purchase_risk_hold: {
        Args: {
          p_payment_id: string
          p_provider_event_id: string
          p_reason: string
          p_session_id: string
        }
        Returns: Json
      }
      apply_kids_stripe_event: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_occurred_at: string
          p_paid: boolean
          p_paid_invoice_id: string
          p_parent_id: string
          p_period_end: string
          p_period_start: string
          p_price_id: string
          p_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      apply_kids_stripe_refund: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_invoice_amount: number
          p_invoice_id: string
          p_occurred_at: string
          p_parent_id: string
          p_refund_amount: number
          p_refund_id: string
          p_refund_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      apply_review_outcome: {
        Args: { p_lesson_id: string; p_passed: boolean; p_user_id: string }
        Returns: undefined
      }
      apply_stripe_live_risk_hold: {
        Args: {
          p_charge_id: string
          p_customer_id: string
          p_event_id: string
          p_invoice_id: string
          p_occurred_at: string
          p_price_id: string
          p_reason: string
          p_scope: string
          p_subscription_id: string
          p_user_id: string
        }
        Returns: Json
      }
      apply_stripe_refund_event: {
        Args: {
          p_amount_minor: number
          p_checkout_generation: string
          p_currency_code: string
          p_effective_at: string
          p_event_type: string
          p_gateway_customer_id: string
          p_gateway_event_id: string
          p_gateway_invoice_id: string
          p_gateway_refund_id: string
          p_gateway_subscription_id: string
          p_is_latest_invoice: boolean
          p_status: string
        }
        Returns: Json
      }
      apply_stripe_webhook_event: {
        Args: {
          p_amount_minor?: number
          p_cancel_at_period_end: boolean
          p_currency_code?: string
          p_effective_at: string
          p_event_type: string
          p_gateway_customer_id: string
          p_gateway_event_id: string
          p_gateway_status: string
          p_gateway_subscription_id: string
          p_gateway_transaction_id?: string
          p_market_price_id: string
          p_payload_minimized?: Json
          p_period_end: string
          p_period_start: string
          p_plan_version_id: string
          p_subscription_id: string
          p_transition: string
          p_user_id: string
        }
        Returns: Json
      }
      apply_technical_stripe_event: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_occurred_at: string
          p_paid: boolean
          p_paid_invoice_id: string
          p_parent_id: string
          p_period_end: string
          p_period_start: string
          p_price_id: string
          p_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      apply_technical_stripe_refund: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_invoice_amount: number
          p_invoice_id: string
          p_occurred_at: string
          p_parent_id: string
          p_refund_amount: number
          p_refund_id: string
          p_refund_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      assistant_auto_ai_clear: { Args: { p_release: string }; Returns: boolean }
      assistant_auto_check: {
        Args: { p_job: string; p_lease: string; p_request: string }
        Returns: boolean
      }
      assistant_auto_claim: {
        Args: { p_keys: Json; p_request: string }
        Returns: Json
      }
      assistant_auto_finish: {
        Args: {
          p_done: boolean
          p_job: string
          p_lease: string
          p_receipt: Json
          p_request: string
        }
        Returns: boolean
      }
      assistant_auto_hold: {
        Args: {
          p_code: string
          p_job: string
          p_lease: string
          p_request: string
        }
        Returns: boolean
      }
      assistant_auto_link_sources: { Args: { p_keys: Json }; Returns: boolean }
      assistant_auto_publish_academic: {
        Args: { p_job: string; p_lease: string; p_request: string }
        Returns: boolean
      }
      assistant_auto_publish_card: {
        Args: { p_job: string; p_lease: string; p_request: string }
        Returns: boolean
      }
      assistant_auto_receipt: {
        Args: {
          p_job: string
          p_offset: number
          p_receipt: Json
          p_request: string
        }
        Returns: boolean
      }
      assistant_auto_register: {
        Args: { p_jobs: Json; p_registry: Json }
        Returns: Json
      }
      assistant_auto_reserve: {
        Args: { p_job: string; p_lease: string; p_request: string }
        Returns: boolean
      }
      assistant_auto_source_revisions: {
        Args: { p_registry: Json }
        Returns: Json
      }
      assistant_auto_status: { Args: Record<PropertyKey, never>; Returns: Json }
      assistant_card_content_access: {
        Args: { p_card_id: string; p_user_id: string }
        Returns: Json
      }
      assistant_question_balance: {
        Args: {
          p_area: string
          p_child_id?: string
          p_course: string
          p_user_id: string
        }
        Returns: Json
      }
      assistant_question_delivery: {
        Args: { p_fingerprint: string; p_request_id: string; p_user_id: string }
        Returns: Json
      }
      assistant_question_provider_attempt: {
        Args: {
          p_attempt_id: string
          p_fingerprint: string
          p_model: string
          p_request_id: string
          p_status?: string
          p_user_id: string
        }
        Returns: Json
      }
      attach_scoped_checkout_intent: {
        Args: {
          p_generation: string
          p_key: string
          p_scope: string
          p_session: string
          p_user_id: string
        }
        Returns: boolean
      }
      auth_signup_email_profile: {
        Args: { p_email: string }
        Returns: {
          full_name: string
          preferred_locale: string
        }[]
      }
      award_campaign_manual_time: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      begin_contact_intake: {
        Args: { p_claim: string; p_id: string }
        Returns: boolean
      }
      begin_contact_mail_send: {
        Args: { p_claim: string; p_id: string; p_owner: string }
        Returns: boolean
      }
      bind_commercial_purchase_session: {
        Args: {
          p_customer_id: string
          p_price_id: string
          p_product_id: string
          p_purchase_id: string
          p_session_id: string
        }
        Returns: Json
      }
      bind_stripe_live_offer: {
        Args: {
          p_customer_id: string
          p_reservation_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      card_assistant_access: {
        Args: {
          p_area: string
          p_card: string
          p_locale: string
          p_profile?: string
          p_step: string
        }
        Returns: boolean
      }
      card_assistant_chunk_json: {
        Args: {
          c: Omit<
            Database["public"]["Tables"]["card_assistant_chunks"]["Row"],
            Database["public"]["Tables"]["card_assistant_chunks"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      card_assistant_existing: {
        Args: {
          p_area: string
          p_card: string
          p_locale: string
          p_step: string
        }
        Returns: Json
      }
      card_assistant_match: {
        Args: {
          p_area: string
          p_card: string
          p_embedding: string
          p_limit?: number
          p_locale: string
        }
        Returns: Json
      }
      card_assistant_previous_advance: {
        Args: { p_lease_token: string; p_next_stage: string; p_user_id: string }
        Returns: Json
      }
      card_assistant_review_allowed: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      card_assistant_sync_source: {
        Args: {
          p_area: string
          p_card: string
          p_locale: string
          p_payload: Json
          p_payload_sha: string
          p_rows: Json
          p_source_sha: string
          p_step: string
        }
        Returns: number
      }
      card_assistant_take_question: {
        Args: {
          p_area: string
          p_card: string
          p_locale: string
          p_profile: string
          p_request: string
          p_step: string
        }
        Returns: boolean
      }
      claim_account_welcome_email: {
        Args: { p_user: string }
        Returns: {
          claim_token: string
          display_name: string
          preferred_locale: string
          recipient: string
          template_version: number
          user_id: string
        }[]
      }
      claim_account_welcome_emails: {
        Args: Record<PropertyKey, never>
        Returns: {
          claim_token: string
          recipient: string
          user_id: string
        }[]
      }
      claim_account_welcome_emails_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          claim_token: string
          display_name: string
          preferred_locale: string
          recipient: string
          template_version: number
          user_id: string
        }[]
      }
      claim_active_device: { Args: { p_device_id: string }; Returns: string }
      claim_campaign_stripe_renewals: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      claim_contact_acknowledgement: {
        Args: { p_id: string }
        Returns: {
          claim_token: string
          html_body: string
          id: string
          recipient: string
          sender: string
          subject: string
          text_body: string
        }[]
      }
      claim_contact_acknowledgements: {
        Args: Record<PropertyKey, never>
        Returns: {
          claim_token: string
          html_body: string
          id: string
          recipient: string
          sender: string
          subject: string
          text_body: string
        }[]
      }
      claim_contact_automation: {
        Args: { p_id?: string; p_owner: string }
        Returns: {
          claim_token: string
          html_body: string
          id: string
          recipient: string
          sender: string
          subject: string
          text_body: string
        }[]
      }
      claim_subscription_mail: {
        Args: Record<PropertyKey, never>
        Returns: {
          claim_token: string
          display_name: string
          event_id: string
          kind: string
          plan_key: string
          preferred_locale: string
          recipient: string
        }[]
      }
      close_commercial_purchase_session: {
        Args: {
          p_customer_id: string
          p_payment_id: string
          p_payment_status: string
          p_purchase_id: string
          p_session_id: string
          p_status: string
        }
        Returns: Json
      }
      close_scoped_checkout_intent: {
        Args: {
          p_disposition: string
          p_generation: string
          p_key: string
          p_scope: string
          p_session: string
          p_subscription?: string
          p_user_id: string
        }
        Returns: boolean
      }
      close_stripe_checkout_intent: {
        Args: {
          p_checkout_generation: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      commerce_command: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      commerce_mail: { Args: { p_action: string; p_data: Json }; Returns: Json }
      commerce_payment_mail: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      commerce_previous_get_my_billing_access_tier: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      commerce_previous_get_my_kids_access_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          access_source: string
          active_until: string
        }[]
      }
      commerce_previous_lc09_advance_deletion: {
        Args: { p_lease_token: string; p_next_stage: string; p_user_id: string }
        Returns: Json
      }
      commerce_previous_lc09_claim_financial_purge: {
        Args: { p_user_id: string }
        Returns: Json
      }
      commerce_previous_lc09_complete_financial_purge: {
        Args: { p_lease_token: string; p_release?: boolean; p_user_id: string }
        Returns: Json
      }
      commerce_previous_record_contact_mail_receipt: {
        Args: {
          p_at: string
          p_email_id: string
          p_event: string
          p_recipient: string
          p_type: string
        }
        Returns: string
      }
      commerce_receipt: {
        Args: { p_action: string; p_actor: string; p_data: Json }
        Returns: Json
      }
      commit_ai_quota: {
        Args: {
          p_idempotency_key: string
          p_input_tokens: number
          p_output_tokens: number
          p_reservation_id: string
        }
        Returns: Json
      }
      complete_account_welcome_email: {
        Args: {
          p_block: boolean
          p_claim: string
          p_email_id: string
          p_user: string
        }
        Returns: boolean
      }
      complete_contact_acknowledgement: {
        Args: {
          p_block: boolean
          p_claim: string
          p_email_id: string
          p_id: string
        }
        Returns: boolean
      }
      complete_contact_intake: {
        Args: { p_accepted: boolean; p_claim: string; p_id: string }
        Returns: boolean
      }
      complete_kids_step: {
        Args: {
          p_lesson: number
          p_level: string
          p_locale: string
          p_profile: string
        }
        Returns: boolean
      }
      complete_native_lesson: {
        Args: { p_lesson: string; p_mission: string; p_user: string }
        Returns: Json
      }
      complete_subscription_mail: {
        Args: {
          p_block: boolean
          p_claim: string
          p_email_id: string
          p_event: string
        }
        Returns: boolean
      }
      confirm_scoped_checkout_intent: {
        Args: {
          p_generation: string
          p_key: string
          p_scope: string
          p_session: string
          p_user_id: string
        }
        Returns: boolean
      }
      confirm_stripe_checkout_generation: {
        Args: { p_checkout_generation: string; p_user_id: string }
        Returns: boolean
      }
      consume_rate_limit: {
        Args: {
          p_bucket_key: string
          p_max_calls: number
          p_user_id: string
          p_window_seconds: number
        }
        Returns: {
          allowed: boolean
          remaining: number
          reset_at: string
        }[]
      }
      consume_stripe_live_offer: {
        Args: {
          p_customer_id: string
          p_invoice_id: string
          p_reservation_id: string
          p_subscription_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      contact_automation_status: {
        Args: { p_id?: string; p_owner: string }
        Returns: Json
      }
      curriculum_admin: {
        Args: { p_action: string; p_data?: Json; p_user: string }
        Returns: Json
      }
      curriculum_asset_source: {
        Args: {
          p_area: string
          p_asset: string
          p_child: string
          p_course: string
          p_lesson: string
          p_locale: string
          p_user: string
          p_version?: string
        }
        Returns: Json
      }
      curriculum_assistant_source: {
        Args: {
          p_area: string
          p_child: string
          p_course: string
          p_embedding?: string
          p_lesson: string
          p_locale: string
          p_user: string
        }
        Returns: Json
      }
      curriculum_catalogue: {
        Args: { p_area: string; p_locale: string }
        Returns: Json
      }
      curriculum_command: {
        Args: { p_action: string; p_data: Json }
        Returns: Json
      }
      curriculum_course_summary: {
        Args: { p_area: string; p_course: string; p_locale: string }
        Returns: Json
      }
      curriculum_index_metadata: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      curriculum_index_operation: {
        Args: { p_action: string; p_data: Json }
        Returns: Json
      }
      curriculum_password_attempt: {
        Args: {
          p_area: string
          p_course: string
          p_ok: boolean
          p_user: string
        }
        Returns: string
      }
      curriculum_password_state: {
        Args: { p_area: string; p_course: string }
        Returns: Json
      }
      curriculum_seo_admin_status: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      curriculum_seo_claim: { Args: Record<PropertyKey, never>; Returns: Json }
      curriculum_seo_finish: {
        Args: { p_lease: string; p_report: Json }
        Returns: boolean
      }
      delete_my_account_data: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      email_access_command: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      email_access_mail: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      evaluate_access: {
        Args: {
          p_resource_id: string
          p_resource_type: string
          p_user_id: string
        }
        Returns: Json
      }
      export_my_data: { Args: Record<PropertyKey, never>; Returns: Json }
      finalize_provider_attempt: {
        Args: {
          p_attempt_index: number
          p_attempt_status: string
          p_input_tokens?: number
          p_output_tokens?: number
          p_provider_cost_micro?: number
          p_reservation_id: string
        }
        Returns: Json
      }
      finish_learning_report: {
        Args: {
          p_report: Json
          p_request: string
          p_token: string
          p_user: string
        }
        Returns: boolean
      }
      free_access_window_command: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      fulfill_commercial_purchase: {
        Args: {
          p_amount_minor: number
          p_currency: string
          p_customer_id: string
          p_paid_at: string
          p_payment_id: string
          p_price_id: string
          p_product_id: string
          p_provider_event_id: string
          p_purchase_id: string
          p_session_id: string
        }
        Returns: Json
      }
      get_academic_assistant_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_user_id: string
        }
        Returns: Json
      }
      get_academic_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_user_id: string
        }
        Returns: Json
      }
      get_academic_stripe_portal_context: {
        Args: { p_user_id: string }
        Returns: Json
      }
      get_admin_insights: { Args: Record<PropertyKey, never>; Returns: Json }
      get_admin_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      get_campaign_stripe_cancellation: {
        Args: { p_source: string; p_user: string }
        Returns: Json
      }
      get_campaign_stripe_renewal: {
        Args: { p_id: string; p_subscription: string }
        Returns: Json
      }
      get_commercial_purchase_by_payment: {
        Args: { p_payment_id: string }
        Returns: Json
      }
      get_commercial_purchase_by_session: {
        Args: { p_session_id: string }
        Returns: Json
      }
      get_entitlement_snapshot: { Args: { p_user_id: string }; Returns: Json }
      get_free_access_announcement: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_kids_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_user_id: string
        }
        Returns: Json
      }
      get_kids_stripe_portal_context: {
        Args: { p_user_id: string }
        Returns: Json
      }
      get_kpi_funnel: { Args: Record<PropertyKey, never>; Returns: Json }
      get_my_billing_access_tier: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_my_commercial_access: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_my_commercial_invitations: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_my_free_access: { Args: Record<PropertyKey, never>; Returns: Json }
      get_my_kids_access_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          access_source: string
          active_until: string
        }[]
      }
      get_my_kids_subscription: {
        Args: Record<PropertyKey, never>
        Returns: {
          paid_through: string
          status: string
        }[]
      }
      get_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_plan_key: string
          p_user_id: string
        }
        Returns: Json
      }
      get_stripe_live_enabled: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      get_stripe_live_offer_evidence: {
        Args: { p_reservation_id: string; p_user_id: string }
        Returns: Json
      }
      get_stripe_live_risk_hold: {
        Args: { p_subscription_id: string; p_user_id: string }
        Returns: boolean
      }
      get_stripe_portal_context: { Args: { p_user_id: string }; Returns: Json }
      get_stripe_portal_environment: {
        Args: { p_scope: string; p_user_id: string }
        Returns: string
      }
      get_technical_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_user_id: string
        }
        Returns: Json
      }
      get_technical_stripe_portal_context: {
        Args: { p_user_id: string }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_user_activity_time: {
        Args: { p_seconds: number }
        Returns: number
      }
      kids_admin_parent_review_ready: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      kids_admin_review_parent: {
        Args: { p_approve: boolean; p_parent_id: string; p_reference: string }
        Returns: undefined
      }
      kids_ai_consent_context: {
        Args: { p_profile: string; p_user: string }
        Returns: Json
      }
      kids_ai_consent_history: {
        Args: { p_before?: number; p_profile: string }
        Returns: Json
      }
      kids_ai_consent_profiles: { Args: { p_after?: string }; Returns: Json }
      kids_ai_consent_state: { Args: { p_profile: string }; Returns: Json }
      kids_block_retention_notice: {
        Args: { p_claim: string; p_notice: string }
        Returns: boolean
      }
      kids_can_access_lesson: {
        Args: {
          requested_lesson: number
          requested_level: string
          requested_locale: string
          requested_profile: string
        }
        Returns: boolean
      }
      kids_catalogue_title_snapshot: {
        Args: { p_level: string; p_locale: string }
        Returns: Json
      }
      kids_claim_retention_notices: {
        Args: { p_limit?: number }
        Returns: {
          claim_token: string
          expiry: string
          first_attempt_at: string
          notice_id: string
          recipient_email: string
        }[]
      }
      kids_delete_expired_profiles: {
        Args: { p_notice: string }
        Returns: number
      }
      kids_journey: {
        Args: { p_locale: string; p_profile: string }
        Returns: Json
      }
      kids_parent_accept_ai_consent: {
        Args: {
          p_accepted: boolean
          p_expected_event_id?: string
          p_hash: string
          p_locale: string
          p_notice: string
          p_profile: string
          p_request_id: string
        }
        Returns: Json
      }
      kids_parent_can_manage_profiles: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      kids_parent_confirm_privacy: {
        Args: { p_accepted: boolean; p_policy_id: string }
        Returns: string
      }
      kids_parent_create_consented_profile: {
        Args: {
          p_accepted: boolean
          p_display_name: string
          p_level_id: string
          p_policy_id: string
        }
        Returns: string
      }
      kids_parent_privacy_record: {
        Args: Record<PropertyKey, never>
        Returns: {
          attested_at: string
          policy_id: string
          policy_version: string
        }[]
      }
      kids_parent_request_review:
        | { Args: { p_acknowledged: boolean }; Returns: string }
        | {
            Args: {
              p_acknowledged: boolean
              p_adult_confirmed: boolean
              p_country_code: string
            }
            Returns: string
          }
      kids_parent_withdraw_ai_consent: {
        Args: {
          p_expected_event_id: string
          p_profile: string
          p_request_id: string
        }
        Returns: Json
      }
      kids_parent_withdraw_consent: {
        Args: { p_profile: string }
        Returns: undefined
      }
      kids_prepare_retention_notices: {
        Args: { p_limit?: number }
        Returns: number
      }
      kids_profile_has_consent: {
        Args: { p_profile: string }
        Returns: boolean
      }
      kids_public_launch_open: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      kids_record_retention_delivery: {
        Args: {
          p_email_id: string
          p_event_id: string
          p_kind: string
          p_occurred_at: string
          p_recipient: string
        }
        Returns: boolean
      }
      kids_record_retention_submission: {
        Args: { p_claim: string; p_email_id: string; p_notice: string }
        Returns: boolean
      }
      kids_retention_deletion_candidates: {
        Args: { p_limit?: number }
        Returns: {
          notice_id: string
        }[]
      }
      lc09_account_active: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      lc09_advance_deletion: {
        Args: { p_lease_token: string; p_next_stage: string; p_user_id: string }
        Returns: Json
      }
      lc09_begin_kids_checkout: {
        Args: { p_key: string; p_parameters: string; p_user_id: string }
        Returns: Json
      }
      lc09_claim_deletion: { Args: { p_user_id: string }; Returns: Json }
      lc09_claim_financial_purge: { Args: { p_user_id: string }; Returns: Json }
      lc09_claim_live_deletion: { Args: { p_user_id: string }; Returns: Json }
      lc09_claim_live_financial_purge: {
        Args: { p_user_id: string }
        Returns: Json
      }
      lc09_complete_financial_purge: {
        Args: { p_lease_token: string; p_release?: boolean; p_user_id: string }
        Returns: Json
      }
      lc09_deletion_candidates: {
        Args: { p_limit?: number }
        Returns: string[]
      }
      lc09_financial_expired: { Args: { p_user_id: string }; Returns: boolean }
      lc09_financial_purge_candidates: {
        Args: { p_limit?: number }
        Returns: string[]
      }
      lc09_previous_apply_kids_stripe_event: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_occurred_at: string
          p_paid: boolean
          p_paid_invoice_id: string
          p_parent_id: string
          p_period_end: string
          p_period_start: string
          p_price_id: string
          p_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      lc09_previous_apply_kids_stripe_refund: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_invoice_amount: number
          p_invoice_id: string
          p_occurred_at: string
          p_parent_id: string
          p_refund_amount: number
          p_refund_id: string
          p_refund_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      lc09_previous_apply_stripe_webhook_event: {
        Args: {
          p_amount_minor?: number
          p_cancel_at_period_end: boolean
          p_currency_code?: string
          p_effective_at: string
          p_event_type: string
          p_gateway_customer_id: string
          p_gateway_event_id: string
          p_gateway_status: string
          p_gateway_subscription_id: string
          p_gateway_transaction_id?: string
          p_market_price_id: string
          p_payload_minimized?: Json
          p_period_end: string
          p_period_start: string
          p_plan_version_id: string
          p_subscription_id: string
          p_transition: string
          p_user_id: string
        }
        Returns: Json
      }
      lc09_previous_confirm_stripe_checkout_generation: {
        Args: { p_checkout_generation: string; p_user_id: string }
        Returns: boolean
      }
      lc09_previous_get_kids_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_user_id: string
        }
        Returns: Json
      }
      lc09_previous_get_kids_stripe_portal_context: {
        Args: { p_user_id: string }
        Returns: Json
      }
      lc09_previous_get_my_billing_access_tier: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      lc09_previous_get_my_kids_access_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          access_source: string
          active_until: string
        }[]
      }
      lc09_previous_get_my_kids_subscription: {
        Args: Record<PropertyKey, never>
        Returns: {
          paid_through: string
          status: string
        }[]
      }
      lc09_previous_get_stripe_checkout_context: {
        Args: {
          p_billing_interval: string
          p_market_code: string
          p_plan_key: string
          p_user_id: string
        }
        Returns: Json
      }
      lc09_previous_get_stripe_portal_context: {
        Args: { p_user_id: string }
        Returns: Json
      }
      lc09_previous_has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      lc09_previous_kids_parent_can_manage_profiles: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      lc09_previous_kids_parent_privacy_record: {
        Args: Record<PropertyKey, never>
        Returns: {
          attested_at: string
          policy_id: string
          policy_version: string
        }[]
      }
      lc09_previous_prepare_stripe_checkout: {
        Args: {
          p_billing_interval: string
          p_currency_code: string
          p_gateway_customer_id: string
          p_idempotency_key: string
          p_market_code: string
          p_market_price_id: string
          p_plan_version_id: string
          p_user_id: string
        }
        Returns: Json
      }
      lc09_previous_record_stripe_checkout_session: {
        Args: {
          p_checkout_generation: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      lc09_previous_register_kids_stripe_customer: {
        Args: { p_customer_id: string; p_user_id: string }
        Returns: string
      }
      lc09_record_kids_checkout: {
        Args: {
          p_attempt: string
          p_expired?: boolean
          p_session: string
          p_user_id: string
        }
        Returns: boolean
      }
      lc09_record_live_checkout_proof: {
        Args: {
          p_customer_id: string
          p_disposition: string
          p_intent_id: string
          p_kind: string
          p_lease_token: string
          p_payment_id?: string
          p_session_id: string
          p_subscription_id?: string
          p_user_id: string
        }
        Returns: boolean
      }
      lc09_renew_live_lifecycle_lease: {
        Args: { p_lease_token: string; p_phase: string; p_user_id: string }
        Returns: Json
      }
      lc09_retained_apply_kids_stripe_event: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_occurred_at: string
          p_paid: boolean
          p_paid_invoice_id: string
          p_parent_id: string
          p_period_end: string
          p_period_start: string
          p_price_id: string
          p_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      lc09_retained_apply_kids_stripe_refund: {
        Args: {
          p_customer_id: string
          p_event_id: string
          p_invoice_amount: number
          p_invoice_id: string
          p_occurred_at: string
          p_parent_id: string
          p_refund_amount: number
          p_refund_id: string
          p_refund_status: string
          p_subscription_id: string
        }
        Returns: boolean
      }
      lc09_retained_apply_stripe_webhook_event: {
        Args: {
          p_amount_minor?: number
          p_cancel_at_period_end: boolean
          p_currency_code?: string
          p_effective_at: string
          p_event_type: string
          p_gateway_customer_id: string
          p_gateway_event_id: string
          p_gateway_status: string
          p_gateway_subscription_id: string
          p_gateway_transaction_id?: string
          p_market_price_id: string
          p_payload_minimized?: Json
          p_period_end: string
          p_period_start: string
          p_plan_version_id: string
          p_subscription_id: string
          p_transition: string
          p_user_id: string
        }
        Returns: Json
      }
      learning_command: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      learning_previous_academic_command: {
        Args: {
          p_action: string
          p_course?: string
          p_data?: Json
          p_lesson?: string
          p_locale?: string
        }
        Returns: Json
      }
      learning_previous_technical_command: {
        Args: {
          p_action: string
          p_data?: Json
          p_lesson?: string
          p_locale?: string
        }
        Returns: Json
      }
      learning_reports: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      list_commercial_purchase_options: {
        Args: { p_user_id: string }
        Returns: Json
      }
      m17_previous_advance_deletion: {
        Args: { p_lease_token: string; p_next_stage: string; p_user_id: string }
        Returns: Json
      }
      m17_previous_claim_financial_purge: {
        Args: { p_user_id: string }
        Returns: Json
      }
      m17_previous_complete_financial_purge: {
        Args: { p_lease_token: string; p_release?: boolean; p_user_id: string }
        Returns: Json
      }
      mark_roadmap_done: { Args: { p_item_id: string }; Returns: undefined }
      masaarat_account_access: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      match_knowledge_chunks: {
        Args: {
          match_count?: number
          min_similarity?: number
          p_lesson_id?: string
          p_module_id?: string
          p_path_id?: string
          query_embedding: string
        }
        Returns: {
          content: string
          id: string
          lesson_id: string
          metadata: Json
          module_id: string
          path_id: string
          similarity: number
          source_id: string
          source_type: string
          title: string
        }[]
      }
      match_locale_knowledge_chunks: {
        Args: {
          match_count?: number
          min_similarity?: number
          p_allow_module_fallback?: boolean
          p_content_version?: string
          p_lesson_id?: string
          p_locale: string
          p_module_id?: string
          p_path_id?: string
          query_embedding: string
        }
        Returns: {
          chunk_checksum: string
          chunk_position: number
          content: string
          content_type: string
          content_version: string
          id: string
          index_version: string
          lesson_id: string
          locale: string
          metadata: Json
          module_id: string
          package_checksum: string
          package_path: string
          path_id: string
          production_route: string
          same_lesson_rank: number
          section_index: number
          section_role: string
          similarity: number
          source_id: string
          source_sha: string
          source_type: string
          title: string
        }[]
      }
      mcp_change_connection: {
        Args: {
          p_action: string
          p_generation: number
          p_key: string
          p_payload?: Json
          p_user: string
        }
        Returns: boolean
      }
      mcp_prune_expired: { Args: Record<PropertyKey, never>; Returns: number }
      mcp_session_active: {
        Args: { p_session: string; p_user: string }
        Returns: boolean
      }
      mcp_store: {
        Args: {
          p_action: string
          p_expires?: string
          p_key: string
          p_namespace: string
          p_payload?: Json
          p_user?: string
        }
        Returns: Json
      }
      package_account_manage: { Args: { cmd: Json }; Returns: Json }
      package_account_read: { Args: Record<PropertyKey, never>; Returns: Json }
      package_assistant_question_balance: {
        Args: {
          p_area: string
          p_child_id: string
          p_course: string
          p_lesson: string
          p_locale: string
          p_user_id: string
        }
        Returns: Json
      }
      package_assistant_question_delivery: {
        Args: { p_fingerprint: string; p_request_id: string; p_user_id: string }
        Returns: Json
      }
      package_assistant_question_provider_attempt: {
        Args: {
          p_attempt_id: string
          p_fingerprint: string
          p_model: string
          p_request_id: string
          p_status: string
          p_user_id: string
        }
        Returns: Json
      }
      package_bind_stripe: {
        Args: {
          amount: number
          buyer: string
          checkout: string
          denomination: string
          target: string
        }
        Returns: boolean
      }
      package_buyer_country: {
        Args: { principal: string; selected_country: string }
        Returns: string
      }
      package_discount_command: { Args: { cmd: Json }; Returns: Json }
      package_discount_confirm: { Args: { quote_id: string }; Returns: string }
      package_discount_prepare: {
        Args: { card_code: string; recipient_id: string }
        Returns: Json
      }
      package_editor_command: { Args: { cmd: Json }; Returns: Json }
      package_public_prices: { Args: Record<PropertyKey, never>; Returns: Json }
      package_quote_dates: {
        Args: { choices: Json; principal: string; region_code: string }
        Returns: Json
      }
      package_quote_save: {
        Args: {
          amount: number
          principal: string
          quote_id: string
          region_code: string
          terms: Json
        }
        Returns: Json
      }
      package_quote_snapshot: {
        Args: {
          choices: Json
          entered_code: string
          principal: string
          region_code: string
        }
        Returns: Json
      }
      package_reserve_assistant_question: {
        Args: {
          p_area: string
          p_child_id: string
          p_course: string
          p_fingerprint: string
          p_lesson: string
          p_locale: string
          p_request_id: string
          p_user_id: string
        }
        Returns: Json
      }
      package_settle_assistant_question: {
        Args: {
          p_fingerprint: string
          p_outcome: string
          p_request_id: string
          p_response: Json
          p_user_id: string
        }
        Returns: Json
      }
      package_stripe_adjust: {
        Args: {
          amount: number
          buyer: string
          changes: Json
          charge: string
          checkout: string
          denomination: string
          intent: string
          notification: string
          paid_at: string
          target: string
        }
        Returns: string
      }
      package_stripe_order: {
        Args: { path_titles?: Json; quote_id: string; request_id: string }
        Returns: Json
      }
      package_stripe_paid: {
        Args: {
          amount: number
          buyer: string
          charge: string
          checkout: string
          denomination: string
          intent: string
          notification: string
          paid_at: string
          target: string
        }
        Returns: string
      }
      package_stripe_unpaid: {
        Args: {
          amount: number
          buyer: string
          checkout: string
          cutoff: string
          denomination: string
          target: string
        }
        Returns: boolean
      }
      package_transfer_order: {
        Args: {
          path_titles?: Json
          quote_id: string
          rail: string
          request_id: string
        }
        Returns: string
      }
      prepare_commercial_purchase: {
        Args: {
          p_area: string
          p_child_id: string
          p_course: string
          p_kind: string
          p_offer?: Json
          p_request_id: string
          p_user_id: string
          p_wallet_scope?: string
        }
        Returns: Json
      }
      prepare_contact_automation: {
        Args: { p_id?: string; p_owner: string }
        Returns: Json
      }
      prepare_scoped_checkout_intent: {
        Args: {
          p_offer?: boolean
          p_parameters: string
          p_scope: string
          p_user_id: string
        }
        Returns: Json
      }
      prepare_stripe_checkout: {
        Args: {
          p_billing_interval: string
          p_currency_code: string
          p_gateway_customer_id: string
          p_idempotency_key: string
          p_market_code: string
          p_market_price_id: string
          p_plan_version_id: string
          p_user_id: string
        }
        Returns: Json
      }
      prune_assistant_response_cache: {
        Args: { p_limit?: number }
        Returns: Json
      }
      queue_commerce_payment_confirmation: {
        Args: { p_order: string }
        Returns: Json
      }
      queue_contact_acknowledgement: {
        Args: {
          p_html: string
          p_id: string
          p_locale: string
          p_recipient: string
          p_stream: string
          p_subject: string
          p_text: string
        }
        Returns: undefined
      }
      queue_contact_automation: {
        Args: {
          p_html: string
          p_id: string
          p_locale: string
          p_owner_html: string
          p_owner_subject: string
          p_owner_text: string
          p_processing_consent: boolean
          p_recipient: string
          p_stream: string
          p_subject: string
          p_text: string
        }
        Returns: boolean
      }
      rag_activate_index_upgrade: {
        Args: { p_expected_active_version_key: string; p_version_key: string }
        Returns: Json
      }
      rag_claim_next_import_batch: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      rag_commit_import_batch: {
        Args: { p_lease_token: string; p_rows: Json }
        Returns: Json
      }
      rag_current_activate: {
        Args: {
          p_execution_id: string
          p_expected_active: string
          p_release_id: string
          p_request_id: string
        }
        Returns: Json
      }
      rag_current_claim: {
        Args: {
          p_execution_id: string
          p_release_id: string
          p_request_id: string
        }
        Returns: Json
      }
      rag_current_commit: {
        Args: {
          p_execution_id: string
          p_lease_token: string
          p_release_id: string
          p_request_id: string
          p_rows: Json
        }
        Returns: Json
      }
      rag_current_fail: {
        Args: {
          p_execution_id: string
          p_lease_token: string
          p_release_id: string
          p_request_id: string
        }
        Returns: Json
      }
      rag_current_initialize: {
        Args: { p_material: string; p_release_id: string; p_request_id: string }
        Returns: Json
      }
      rag_current_legacy_audit: {
        Args: { p_release_id: string }
        Returns: Json
      }
      rag_current_prior_ai_clear: {
        Args: { p_release_id: string }
        Returns: boolean
      }
      rag_current_require_unretired: {
        Args: { p_release_id: string }
        Returns: undefined
      }
      rag_current_reserve_provider: {
        Args: {
          p_execution_id: string
          p_lease_token: string
          p_release_id: string
          p_request_id: string
        }
        Returns: Json
      }
      rag_current_retire_verified: {
        Args: {
          p_execution_id: string
          p_expected_audit_sha256: string
          p_release_id: string
          p_successor_execution: string
          p_unknown_request: string
        }
        Returns: Json
      }
      rag_current_retirement_coverage: {
        Args: {
          p_full: boolean
          p_release_id: string
          p_successor: string
          p_unknown_request: string
        }
        Returns: Json
      }
      rag_current_retirement_valid: {
        Args: { p_release_id: string }
        Returns: boolean
      }
      rag_current_rollback: {
        Args: {
          p_execution_id: string
          p_expected_active: string
          p_release_id: string
          p_request_id: string
        }
        Returns: Json
      }
      rag_current_row_valid: {
        Args: {
          a: Json
          k: Omit<
            Database["public"]["Tables"]["knowledge_chunks"]["Row"],
            Database["public"]["Tables"]["knowledge_chunks"]["ComputedFields"]
          >
          p_id: string
        }
        Returns: boolean
      }
      rag_current_status: { Args: { p_release_id: string }; Returns: Json }
      rag_deactivate_first_active_version: {
        Args: { p_version_key: string }
        Returns: Json
      }
      rag_fail_import_batch: {
        Args: { p_error_code: string; p_lease_token: string }
        Returns: Json
      }
      rag_get_import_evidence: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      rag_get_import_status: { Args: Record<PropertyKey, never>; Returns: Json }
      rag_initialize_or_resume_import: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      rag_locked_provenance: {
        Args: Record<PropertyKey, never>
        Returns: {
          authoritative_lookup_sha256: string
          batch_size: number
          chunk_manifest_sha256: string
          chunks_sha256: string
          embedding_dimensions: number
          embedding_model: string
          expected_chunk_count: number
          expected_package_count: number
          index_version: string
          max_provider_attempts: number
          package_manifest_sha256: string
          planned_batch_count: number
          source_sha: string
        }[]
      }
      rag_require_service_role: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rag_reusable_embeddings: { Args: { p_requests: Json }; Returns: Json }
      rag_rollback_index_upgrade: {
        Args: { p_active_version_key: string; p_restore_version_key: string }
        Returns: Json
      }
      rag_validate_staging_import: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      read_contact_intake_state: {
        Args: { p_id: string; p_recovery_hash: string }
        Returns: string
      }
      record_contact_mail_receipt: {
        Args: {
          p_at: string
          p_email_id: string
          p_event: string
          p_recipient: string
          p_type: string
        }
        Returns: string
      }
      record_learning_assessment: {
        Args: {
          p_area: string
          p_course: string
          p_kind?: string
          p_lesson: string
          p_locale: string
          p_profile: string
          p_request: string
          p_result: Json
          p_source: Json
          p_submission: Json
          p_user: string
          p_version: string
        }
        Returns: Json
      }
      record_stripe_checkout_session: {
        Args: {
          p_checkout_generation: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      record_user_activity: { Args: Record<PropertyKey, never>; Returns: Json }
      register_academic_assistant_stripe_price: {
        Args: {
          p_amount_minor: number
          p_billing_interval: string
          p_currency_code: string
          p_discounted: boolean
          p_market_code: string
          p_price_id: string
          p_product_id: string
        }
        Returns: string
      }
      register_academic_stripe_price: {
        Args: {
          p_amount_minor: number
          p_billing_interval: string
          p_currency_code: string
          p_discounted: boolean
          p_market_code: string
          p_price_id: string
          p_product_id: string
        }
        Returns: string
      }
      register_kids_stripe_customer: {
        Args: { p_customer_id: string; p_user_id: string }
        Returns: string
      }
      register_kids_stripe_price: {
        Args: {
          p_amount_minor: number
          p_billing_interval: string
          p_currency_code: string
          p_discounted: boolean
          p_market_code: string
          p_price_id: string
          p_product_id: string
        }
        Returns: string
      }
      register_provider_attempt: {
        Args: {
          p_attempt_idempotency_key?: string
          p_provider: string
          p_provider_request_id: string
          p_reservation_id: string
        }
        Returns: Json
      }
      register_stripe_gateway_catalog: {
        Args: {
          p_gateway_price_id: string
          p_gateway_product_id: string
          p_market_price_id: string
        }
        Returns: Json
      }
      register_technical_stripe_price: {
        Args: {
          p_amount_minor: number
          p_billing_interval: string
          p_currency_code: string
          p_discounted: boolean
          p_market_code: string
          p_price_id: string
          p_product_id: string
        }
        Returns: string
      }
      release_ai_quota: {
        Args: { p_idempotency_key: string; p_reservation_id: string }
        Returns: Json
      }
      remember_kids_catalogue_titles: {
        Args: {
          p_level: string
          p_locale: string
          p_revision: string
          p_titles: Json
        }
        Returns: boolean
      }
      request_account_deletion: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      reserve_assistant_question: {
        Args: {
          p_area: string
          p_child_id: string
          p_course: string
          p_fingerprint: string
          p_lesson: string
          p_locale: string
          p_request_id: string
          p_user_id: string
        }
        Returns: Json
      }
      reserve_contact_intake: {
        Args: {
          p_html: string
          p_id: string
          p_locale: string
          p_owner_html: string
          p_owner_subject: string
          p_owner_text: string
          p_payload_hash: string
          p_processing_consent: boolean
          p_recipient: string
          p_recovery_hash?: string
          p_stream: string
          p_subject: string
          p_text: string
        }
        Returns: Json
      }
      reserve_learner_ai_access: {
        Args: {
          p_category: string
          p_idempotency_key: string
          p_lesson_id: string
          p_request_id: string
          p_units: number
          p_user_id: string
        }
        Returns: Json
      }
      reserve_stripe_live_offer: {
        Args: {
          p_code: string
          p_interval: string
          p_key: string
          p_market: string
          p_package: string
          p_phone: string
          p_renewal?: boolean
          p_user_id: string
        }
        Returns: Json
      }
      resolve_stripe_subscription_plan: {
        Args: { p_gateway_price_id: string }
        Returns: Json
      }
      rollback_rag_index_version: {
        Args: { p_version_key: string }
        Returns: Json
      }
      select_commercial_discount: {
        Args: {
          p_code: string
          p_interval: string
          p_market: string
          p_package: string
          p_renewal?: boolean
          p_user_id: string
        }
        Returns: Json
      }
      set_communications_starts_paused: {
        Args: { p_actor: string; p_paused: boolean }
        Returns: Json
      }
      settle_assistant_question: {
        Args: {
          p_fingerprint: string
          p_outcome: string
          p_request_id: string
          p_response: Json
          p_user_id: string
        }
        Returns: Json
      }
      skip_mission_for_user: {
        Args: { p_lesson_id: string; p_mission_id: string }
        Returns: {
          attempt_count: number
          created_at: string
          evaluated_at: string | null
          feedback: string | null
          id: string
          lesson_id: string | null
          mission_id: string
          score: number | null
          status: Database["public"]["Enums"]["mission_submission_status"]
          submission_metadata: NonNullable<Json>
          submission_text: string | null
          submission_url: string | null
          submitted_at: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "mission_submissions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      step_campaign_stripe_renewal: {
        Args: {
          p_code?: string
          p_id: string
          p_lease: string
          p_price?: string
          p_schedule?: string
          p_start?: number
          p_step: string
        }
        Returns: boolean
      }
      store_learning_content_version: {
        Args: {
          p_lesson: string
          p_locale: string
          p_payload: Json
          p_user: string
          p_version: string
        }
        Returns: boolean
      }
      stripe_live_offer_admin: {
        Args: { p_action: string; p_actor: string; p_data: Json }
        Returns: Json
      }
      submit_mission_for_evaluation: {
        Args: { p_submission_id: string }
        Returns: {
          attempt_count: number
          created_at: string
          evaluated_at: string | null
          feedback: string | null
          id: string
          lesson_id: string | null
          mission_id: string
          score: number | null
          status: Database["public"]["Enums"]["mission_submission_status"]
          submission_metadata: NonNullable<Json>
          submission_text: string | null
          submission_url: string | null
          submitted_at: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "mission_submissions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      support_begin_outbound: {
        Args: { p_attempt_hash: string; p_conversation_hash: string }
        Returns: boolean
      }
      support_claim_event: {
        Args: { p_event_key: string; p_provider: string; p_sender_hash: string }
        Returns: string
      }
      support_claim_meta_event: {
        Args: { p_event_key: string; p_provider: string; p_sender_hash: string }
        Returns: string
      }
      support_finish_outbound: {
        Args: { p_attempt_hash: string; p_mid_hash: string; p_status: string }
        Returns: boolean
      }
      support_get_topic: { Args: { p_key: string }; Returns: Json }
      support_mark_event: {
        Args: { p_event_key: string; p_provider: string; p_status: string }
        Returns: boolean
      }
      support_match_echo: {
        Args: { p_conversation_hash: string; p_mid_hash: string }
        Returns: string
      }
      support_reconcile_begin: { Args: { p_source: string }; Returns: Json }
      support_reconcile_finish: {
        Args: {
          p_counts: Json
          p_cursor: string
          p_paused_reason: string
          p_source: string
        }
        Returns: undefined
      }
      support_set_handoff: {
        Args: { p_hours: number; p_sender_hash: string }
        Returns: undefined
      }
      support_set_topic: {
        Args: { p_key: string; p_topic: Json }
        Returns: undefined
      }
      technical_can_access: { Args: { p_lesson: string }; Returns: boolean }
      technical_command: {
        Args: {
          p_action: string
          p_data?: Json
          p_lesson?: string
          p_locale?: string
        }
        Returns: Json
      }
      technical_command_before_quiz_ordering: {
        Args: {
          p_action: string
          p_data?: Json
          p_lesson?: string
          p_locale?: string
        }
        Returns: Json
      }
      technical_mail_command: {
        Args: { p_action: string; p_data?: Json }
        Returns: Json
      }
      technical_storage_allowed: { Args: { p_path: string }; Returns: boolean }
      withdraw_contact_automation: { Args: { p_id: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user"
      build_log_type:
        | "mission_started"
        | "mission_completed"
        | "lesson_completed"
        | "milestone"
        | "runtime_realization"
      learner_goal: "career" | "money" | "curiosity" | "skill" | "business"
      learner_level: "zero" | "casual" | "advanced"
      learner_time: "5min" | "15min" | "60min"
      learner_track:
        | "beginner"
        | "builder"
        | "money"
        | "explorer"
        | "creator"
        | "automator"
        | "analyst"
        | "business"
      lesson_status: "not-started" | "in-progress" | "completed"
      lesson_status_v2: "locked" | "available" | "in_progress" | "completed"
      mission_state: "locked" | "available" | "started" | "completed"
      mission_submission_status:
        | "draft"
        | "submitted"
        | "evaluating"
        | "needs_revision"
        | "passed"
        | "failed"
      roadmap_phase: "A" | "B" | "C" | "inbox" | "D"
      roadmap_status: "todo" | "in_progress" | "done" | "deferred"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user"],
      build_log_type: [
        "mission_started",
        "mission_completed",
        "lesson_completed",
        "milestone",
        "runtime_realization",
      ],
      learner_goal: ["career", "money", "curiosity", "skill", "business"],
      learner_level: ["zero", "casual", "advanced"],
      learner_time: ["5min", "15min", "60min"],
      learner_track: [
        "beginner",
        "builder",
        "money",
        "explorer",
        "creator",
        "automator",
        "analyst",
        "business",
      ],
      lesson_status: ["not-started", "in-progress", "completed"],
      lesson_status_v2: ["locked", "available", "in_progress", "completed"],
      mission_state: ["locked", "available", "started", "completed"],
      mission_submission_status: [
        "draft",
        "submitted",
        "evaluating",
        "needs_revision",
        "passed",
        "failed",
      ],
      roadmap_phase: ["A", "B", "C", "inbox", "D"],
      roadmap_status: ["todo", "in_progress", "done", "deferred"],
    },
  },
} as const
