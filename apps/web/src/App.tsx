import { BrowserRouter, Routes, Route } from "react-router-dom";
import CustomerMenu from "./pages/CustomerMenu";
import AdminDashboard from "./pages/AdminDashboard";
import SandboxCheckout from "./pages/SandboxCheckout";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CustomerMenu />} />
        <Route path="/r/:slug" element={<CustomerMenu />} />
        <Route path="/payment/sandbox" element={<SandboxCheckout />} />
        <Route path="/admin" element={<AdminDashboard />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
