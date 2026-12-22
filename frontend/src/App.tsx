import { BrowserRouter, Route, Routes } from 'react-router'

import Layout from './Layout'
import AdminBookingsPage from './pages/AdminBookingsPage'
import AdminEventTypesPage from './pages/AdminEventTypesPage'
import AdminLayout from './pages/AdminLayout'
import BookPage from './pages/BookPage'
import EventTypePage from './pages/EventTypePage'
import HomePage from './pages/HomePage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="book" element={<BookPage />} />
          <Route path="book/:id" element={<EventTypePage />} />
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<AdminEventTypesPage />} />
            <Route path="bookings" element={<AdminBookingsPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
