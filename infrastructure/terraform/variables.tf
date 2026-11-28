variable "project_id" {
  description = "Your Google Cloud Project ID for self-hosting DriveBank"
  type        = string
}

variable "region" {
  description = "Google Cloud region"
  type        = string
  default     = "us-central1"
}

variable "zone" {
  description = "Google Cloud zone"
  type        = string
  default     = "us-central1-a"
}

variable "vm_name" {
  description = "Compute Engine instance name"
  type        = string
  default     = "drivebank-server"
}

variable "machine_type" {
  description = "Compute Engine machine type (minimum e2-small recommended)"
  type        = string
  default     = "e2-small"
}

variable "disk_size_gb" {
  description = "Boot SSD size in GiB for metadata, container images, and bounded cache"
  type        = number
  default     = 50
}
