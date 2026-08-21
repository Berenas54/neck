import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthGate } from '../features/auth/AuthGate'
import { ConfirmStep } from '../features/booking/ConfirmStep'
import { GroupStep } from '../features/booking/GroupStep'
import { ServicesStep } from '../features/booking/ServicesStep'
import { SuccessScreen } from '../features/booking/SuccessScreen'
import { AdminScreen } from '../features/admin/AdminScreen'
import { ProfileScreen } from '../features/profile/ProfileScreen'
import { WorkerScreen } from '../features/worker/WorkerScreen'
import { AppLayout } from './AppLayout'

export function App() {
  return (
    <AuthGate>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Navigate to="/booking" replace />} />
          <Route path="/booking" element={<ServicesStep />} />
          <Route path="/booking/group/:index" element={<GroupStep />} />
          <Route path="/booking/confirm" element={<ConfirmStep />} />
          <Route path="/booking/success" element={<SuccessScreen />} />
          <Route path="/profile" element={<ProfileScreen />} />
          <Route path="/worker" element={<WorkerScreen />} />
          <Route path="/admin" element={<AdminScreen />} />
          <Route path="*" element={<Navigate to="/booking" replace />} />
        </Route>
      </Routes>
    </AuthGate>
  )
}
