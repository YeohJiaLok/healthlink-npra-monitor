export type Role = 'patient' | 'doctor' | 'admin';
export type ConsultationType = 'chat' | 'video';
export interface User { id: number; email: string; name: string; role: Role; doctorId: number | null; mustChange: boolean }
export interface AdminUser extends Omit<User, 'mustChange'> { active: boolean; createdAt: string }
export interface Doctor {
  id: number; name: string; specialty: string; photo: string | null; registrationNo: string; state: string; area: string;
  startHour: number; endHour: number; active: boolean; availableNow: boolean;
}
export interface Consultation {
  id: number; patientId: number; patientName: string; doctorId: number; doctorName: string; specialty: string; photo: string | null;
  type: ConsultationType; scheduledAt: string; reason: string | null; status: 'Scheduled' | 'Completed' | 'Cancelled'; notes: string | null;
}
export interface AuditEntry { id: number; at: string; action: string; entity: string; entityId: number | null; ip: string; userName: string | null }
export interface BookingInput { type: ConsultationType; scheduledAt: string; reason: string }
export type DoctorInput = Pick<Doctor, 'name' | 'specialty' | 'registrationNo' | 'state' | 'area' | 'startHour' | 'endHour' | 'active'>;
export interface UserInput { name: string; email?: string; password?: string; role: Role; doctorId: number | null; active: boolean }
export interface Profile { dateOfBirth: string; idNumber: string; phone: string; bloodType: string; allergies: string; conditions: string }
export interface Certificate {
  id: number; serial: string; code: string; consultationId: number; patientName: string; idNumber: string; doctorName: string; registrationNo: string;
  startDate: string; days: number; issuedAt: string; visitAt: string; revokedAt: string | null; revokeReason: string | null; sample: boolean;
}
export interface CertificateInput { startDate: string; days: number }
export type Verification = Pick<Certificate, 'serial' | 'patientName' | 'doctorName' | 'startDate' | 'days' | 'sample'> & { valid: boolean };
