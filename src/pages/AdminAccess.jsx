import SuperAdminsPanel from '@/components/admin/SuperAdminsPanel';
export default function AdminAccess(){
 return <div className="mx-auto w-full max-w-4xl space-y-6"><header><h1 className="font-display text-3xl">Admin access</h1><p className="mt-3 text-sm text-muted-foreground">Super admins can manage every customer and all Command Centre settings. Each has a role: Platform owner or Administrator. Only a platform owner can change who has access.</p></header><SuperAdminsPanel/></div>;
}