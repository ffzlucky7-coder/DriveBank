terraform {
  required_version = ">= 1.5.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone
}

resource "google_service_account" "drivebank_vm_sa" {
  account_id   = "drivebank-vm-sa"
  display_name = "DriveBank Production VM Least-Privilege Service Account"
}

resource "google_project_iam_member" "drivebank_log_writer" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.drivebank_vm_sa.email}"
}

resource "google_project_iam_member" "drivebank_metric_writer" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.drivebank_vm_sa.email}"
}

resource "google_compute_network" "drivebank_vpc" {
  name                    = "drivebank-vpc"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "drivebank_subnet" {
  name          = "drivebank-subnet-${var.region}"
  ip_cidr_range = "10.42.0.0/24"
  region        = var.region
  network       = google_compute_network.drivebank_vpc.id
}

resource "google_compute_address" "drivebank_static_ip" {
  name         = "drivebank-prod-ip"
  region       = var.region
  network_tier = "PREMIUM"
}

# Only expose HTTPS (443) and HTTP ACME challenge (80); restrict SSH to Google IAP range 35.235.240.0/20!
resource "google_compute_firewall" "drivebank_https" {
  name    = "drivebank-allow-https-http"
  network = google_compute_network.drivebank_vpc.name
  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
  allow {
    protocol = "udp"
    ports    = ["443"]
  }
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["drivebank-https"]
}

resource "google_compute_firewall" "drivebank_iap_ssh" {
  name    = "drivebank-allow-iap-ssh"
  network = google_compute_network.drivebank_vpc.name
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
  source_ranges = ["35.235.240.0/20"]
  target_tags   = ["drivebank-https"]
}

resource "google_compute_instance" "drivebank_vm" {
  name         = var.vm_name
  machine_type = var.machine_type
  zone         = var.zone
  tags         = ["drivebank-https"]

  boot_disk {
    initialize_params {
      image = "ubuntu-os-cloud/ubuntu-2404-lts-amd64"
      size  = var.disk_size_gb
      type  = "pd-ssd"
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.drivebank_subnet.id
    access_config {
      nat_ip       = google_compute_address.drivebank_static_ip.address
      network_tier = "PREMIUM"
    }
  }

  metadata = {
    enable-oslogin = "TRUE"
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  scheduling {
    automatic_restart   = true
    on_host_maintenance = "MIGRATE"
  }

  service_account {
    email  = google_service_account.drivebank_vm_sa.email
    scopes = ["cloud-platform"]
  }
}
