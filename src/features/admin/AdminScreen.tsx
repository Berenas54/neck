import { useState } from 'react'
import { ScreenTitle, Segmented } from '../../shared/ui/layout'
import { AdminAppointments } from './AdminAppointments'
import { AdminCatalog } from './AdminCatalog'
import { AdminMasters } from './AdminMasters'
import { AdminSchedule } from './AdminSchedule'
import { AdminStats } from './AdminStats'

type Section = 'appointments' | 'schedule' | 'masters' | 'catalog' | 'stats'

const SECTIONS: Array<{ value: Section; label: string }> = [
  { value: 'appointments', label: 'Записи' },
  { value: 'schedule', label: 'Расписание' },
  { value: 'masters', label: 'Мастера' },
  { value: 'catalog', label: 'Услуги' },
  { value: 'stats', label: 'Статистика' },
]

export function AdminScreen() {
  const [section, setSection] = useState<Section>('appointments')

  return (
    <>
      <ScreenTitle>Администратор</ScreenTitle>

      <div className="space-y-3 px-4 pb-4">
        <Segmented<Section> value={section} options={SECTIONS} onChange={setSection} />

        {section === 'appointments' ? <AdminAppointments /> : null}
        {section === 'schedule' ? <AdminSchedule /> : null}
        {section === 'masters' ? <AdminMasters /> : null}
        {section === 'catalog' ? <AdminCatalog /> : null}
        {section === 'stats' ? <AdminStats /> : null}
      </div>
    </>
  )
}
