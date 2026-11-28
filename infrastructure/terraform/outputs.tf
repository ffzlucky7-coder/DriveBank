output "external_ip" {
  value = google_compute_address.drivebank_static_ip.address
}

output "vm_name" {
  value = google_compute_instance.drivebank_vm.name
}

output "teardown_command" {
  value = "gcloud compute instances delete ${google_compute_instance.drivebank_vm.name} --zone=${var.zone} --project=${var.project_id} --delete-disks=all"
}
